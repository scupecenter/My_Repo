import { Inject, Injectable, Optional } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import { Prisma } from "../generated/prisma/client";
import { ProblemException } from "../common/problem";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { callEmbeddings, callModel, callSpeech, callTranscribe, checkAiEndpoint, discoverProviderModels, providerModel, redactText, type AiConfig, type AiProviderKind } from "./ai.client";
import { mapTranscriptSegments, providerAttemptEndpoints, segmentPages, transcriptSegments, translatePrompt, validSegmentFieldMap } from "./ai-speech";
import { runEvalCases } from "./ai-eval";
import {
  AI_GOVERNANCE_DEFAULTS, activePrompt, candidateFingerprint, citationFreshness, detectLanguage,
  evalByCategory, evalGate, feedbackEvalCandidates, feedbackSummary, knowledgeRefusal, knowledgeStatus,
  automationDecision, capabilityRefusal, capabilityRegistryRefusal, CUSTOM_REGISTER_KEY_PATTERN, externalPartyRefusal, normalizeGovernance, promptDiff, registryRefusal, retrievedContentRefusal, routingDecision, traceFor, usageAnalytics,
  validateGovernance, type AiGovernance, type AiSensitivity, type AiTrace,
} from "./ai-governance";
import {
  buildCitation, circuitBreakerDecision, normalizePlatform, platformGate, redactPii, sanitizeModelOutput, verifyNumericClaims,
  type AiPlatformSettings,
} from "./ai-platform";
import { aiCostSpentThisMonth, aiCostSpentToday, aiPlatformCallerContext, hardCostRefusal, settledCallCost, worstCaseCallEstimate } from "./ai-platform-context";
import { SyslogService } from "../db/syslog.service";
import { AI_PROVIDER_PRESETS, aiProviderStyleOf, clearVertexTokenCache, validDiscoveryFieldMap } from "./ai-providers";
import { visualSettingsBody } from "./ai-visual";
import { AiRegistry81Service } from "./ai-registry81.service";
import { candidateGate81 } from "./ai-registry81.rules";

// One feature list for the whole AI system (union of the ask, memory/semantic and report carriers):
// every switch lives in ai.config.features, off by default, and no carrier's save may drop another's.
const FEATURES = ["draft_text", "summarize", "nl_search", "data_quality", "doc_reading", "doc_pdf", "ask", "ask_memory", "semantic_index", "visual_inspection", "report_summary", "report_anomaly", "report_variance", "report_nl_query", "speech", "live_translation"] as const;

/** The AI Ask settings defaults (9937): today's behaviour until an admin changes them in Settings > AI. */
const AI_ASK_DEFAULTS = {
  // AI-side model tuning only. The Ask caps, citation requirement and answer language are the Ask
  // module's single settings set (ask.features, 3210/3240); they are not duplicated here.
  max_records: 0, max_answer_chars: 8000,
  allow_unanchored: true, scope_kinds: [] as string[],
  temperature: 0.2, system_prompt_extra: "",
  // Ask visibility (show/position/size/shortcut/excluded surfaces) is NOT here:
  // it lives once in ask.features.experience.visibility (9940) and governs the
  // one Ask entry, panel and shortcut.
};
/** The Ask memory settings defaults (9734): today's behaviour until an admin changes them in Settings > AI. */
const AI_MEMORY_DEFAULTS = {
  session_ttl_hours: 24, max_turns: 50, max_sessions: 20,
  context_turns: 10, context_chars: 6000, emergency_stop: false,
  context_max_selection: 100, clarification_enabled: true, proposals_enabled: true,
};
type AiMemorySettings = typeof AI_MEMORY_DEFAULTS;
export { type AiGovernance };
export type AiAskSettings = typeof AI_ASK_DEFAULTS;
export type AiFeature = (typeof FEATURES)[number];

const providerBody = z.object({
  endpoint_url: z.string().max(200).regex(/^(https?:\/\/\S+)?$/),
  models: z.array(z.string().min(1).max(120)), // no arbitrary ceiling: discovery may list every model
  default_model: z.string().max(120),
  timeout_ms: z.number().int().min(3000).max(120000),
  // 9735: the embeddings model of this provider (empty/absent = embeddings not configured). Optional on
  // the wire so an older client that does not know the field cannot wipe a configured model: set()
  // preserves the stored value when the field is absent.
  embeddings_model: z.string().max(120).optional(),
  // 12411 provider adapters (plain settings, never secrets): explicit wire style, Bedrock
  // region + access key id, Vertex project + location, separate embeddings endpoint and the
  // explicit same-origin embeddings-key fallback. Optional on the wire like embeddings_model:
  // set() preserves the stored value when an older client omits the field.
  style: z.enum(["", "openai_compatible", "openrouter", "anthropic", "azure_openai", "gemini", "bedrock", "vertex"]).optional(),
  region: z.string().max(40).regex(/^[a-z0-9-]*$/).optional(),
  access_key_id: z.string().max(128).regex(/^[A-Za-z0-9]*$/).optional(),
  vertex_project: z.string().max(120).regex(/^[a-z0-9-]*$/).optional(),
  vertex_location: z.string().max(40).regex(/^[a-z0-9-]*$/).optional(),
  embeddings_endpoint_url: z.string().max(200).regex(/^(https?:\/\/\S+)?$/).optional(),
  embeddings_key_fallback: z.boolean().optional(),
  discovery_field_map: z.record(z.enum(["id", "name", "owner", "context_tokens", "capabilities", "status"]),
    z.string().min(1).max(80).regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/))
    .refine((m) => validDiscoveryFieldMap(m), { message: "Discovery field paths are plain dot paths." }).optional(),
  speech_model: z.string().max(120).optional(),
  tts_model: z.string().max(120).optional(),
  tts_voice: z.string().max(60).optional(),
  local_fallbacks: z.array(z.object({
    endpoint_url: z.string().max(200).regex(/^https?:\/\/\S+$/),
    default_model: z.string().max(120),
  }).strict()).max(5).optional(),
}).strict();
const configBody = z.object({
  access: z.enum(["off", "read", "read_write"]),
  provider: z.enum(["local", "external"]),
  providers: z.object({ local: providerBody, external: providerBody }).strict(),
  external_allowed: z.boolean(),
  fallback: z.boolean(),
  // Partial on the wire: a client that predates a feature switch omits it, and set() preserves the
  // stored switch instead of refusing the save or switching the other carrier's feature off.
  features: z.partialRecord(z.enum(FEATURES), z.boolean()),
  per_user_daily: z.number().int().min(1).max(1000),
  global_daily: z.number().int().min(1).max(100000),
  keep_text: z.boolean(),
  redact: z.array(z.string().min(1).max(100)).max(50),
  retention_days: z.number().int().min(7).max(3650),
  ask: z.object({
    max_records: z.number().int().min(0).max(10000),
    max_answer_chars: z.number().int().min(200).max(100000),
    allow_unanchored: z.boolean(),
    scope_kinds: z.array(z.string().min(1).max(60)).max(20),
    temperature: z.number().min(0).max(2),
    system_prompt_extra: z.string().max(2000),
  }).strict().optional(),
  governance: z.object({
    evaluation: z.object({
      enabled: z.boolean(), min_pass_rate: z.number().min(0).max(1), max_cases: z.number().int().min(1).max(100),
      block_on_fail: z.boolean(), gate_on_change: z.boolean(), borderline_margin: z.number().min(0).max(0.5),
      require_human_review: z.boolean(),
      golden_sets: z.array(z.object({
        id: z.string().min(1).max(80), version: z.string().min(1).max(60),
        category: z.enum(["arabic_telecom", "citations", "refusal", "rls_leak", "masking", "custom"]),
        cases: z.array(z.object({
          id: z.string().min(1).max(80), feature: z.enum(FEATURES), prompt: z.string().min(1).max(4000),
          category: z.enum(["arabic_telecom", "citations", "refusal", "rls_leak", "masking", "custom"]),
          expect: z.object({ contains: z.array(z.string().max(200)).max(20).optional(), not_contains: z.array(z.string().max(200)).max(20).optional(), min_chars: z.number().int().min(0).max(100000).optional(), max_chars: z.number().int().min(0).max(100000).optional() }).strict(),
        }).strict()).max(50),
      }).strict()).max(10),
    }).strict(),
    registry: z.object({
      enabled: z.boolean(), require_approved: z.boolean(),
      approved_models: z.array(z.string().min(1).max(120)).max(50), blocked_models: z.array(z.string().min(1).max(120)).max(50),
      entries: z.array(z.object({
        provider: z.enum(["local", "external"]), model: z.string().min(1).max(120),
        capabilities: z.array(z.string().min(1).max(60)).max(20), context_tokens: z.number().int().min(0).max(10000000),
        input_cost_per_1k: z.number().min(0).max(1000), output_cost_per_1k: z.number().min(0).max(1000),
        currency: z.string().max(10), data_residency: z.string().max(120),
        expected_latency_ms: z.number().int().min(0).max(600000),
        status: z.enum(["approved", "blocked", "deprecated", "pending"]),
      }).strict()).max(100),
    }).strict(),
    versioning: z.object({
      enabled: z.boolean(), prompt_version: z.string().min(1).max(60), agent_version: z.string().min(1).max(60),
      prompt_versions: z.array(z.object({
        version: z.string().min(1).max(60), text: z.string().max(4000),
        status: z.enum(["draft", "approved", "active", "retired"]), note: z.string().max(500),
      }).strict()).max(50),
    }).strict(),
    analytics: z.object({
      enabled: z.boolean(), group_by: z.enum(["feature", "provider", "model", "status", "user"]),
      alert_error_rate: z.number().min(0).max(1), alert_daily_cost: z.number().min(0).max(1000000),
      alert_latency_p95_ms: z.number().int().min(0).max(600000), alert_min_calls: z.number().int().min(1).max(100000),
    }).strict(),
    feedback: z.object({
      enabled: z.boolean(), require_reason_for_negative: z.boolean(), min_rating_count: z.number().int().min(1).max(10000),
      allow_correction: z.boolean(), feed_eval: z.boolean(), retention_days: z.number().int().min(7).max(3650),
    }).strict(),
    observability: z.object({ enabled: z.boolean(), sample_rate: z.number().min(0).max(1), include_prompt_hash: z.boolean() }).strict(),
    knowledge: z.object({
      enabled: z.boolean(), allowed_source_kinds: z.array(z.string().min(1).max(60)).max(20),
      blocked_source_kinds: z.array(z.string().min(1).max(60)).max(20), require_sources: z.boolean(),
      require_approved_source: z.boolean(), block_stale: z.boolean(), deindex_on_expiry: z.boolean(),
      citation_freshness: z.boolean(), stale_after_days: z.number().int().min(1).max(3650),
      sources: z.array(z.object({
        kind: z.string().min(1).max(60), owner: z.string().max(120),
        status: z.enum(["draft", "approved", "expired", "revoked"]), version: z.string().max(60),
        review_due: z.string().max(40), expires_at: z.string().max(40), approved_by: z.string().max(120),
      }).strict()).max(100),
    }).strict(),
    routing: z.object({
      enabled: z.boolean(), strategy: z.enum(["configured", "local_first", "external_first"]),
      fallback_chain: z.array(z.enum(["local", "external"])).max(2), max_attempts: z.number().int().min(1).max(2),
      sensitive_local_only: z.boolean(),
      rules: z.array(z.object({
        id: z.string().min(1).max(80), feature: z.string().min(1).max(60),
        language: z.enum(["any", "ar", "en"]), sensitivity: z.enum(["any", "public", "internal", "sensitive", "restricted"]),
        prefer: z.enum(["configured", "local", "external"]),
        fallback_chain: z.array(z.enum(["local", "external"])).max(2),
        max_cost_per_1k: z.number().min(0).max(1000), max_latency_ms: z.number().int().min(0).max(600000),
      }).strict()).max(50),
    }).strict(),
    capabilities: z.object({
      enabled: z.boolean(), enforced: z.boolean(),
      switches: z.record(z.enum(["qc", "automation", "operations_manager", "contracts", "meetings", "images", "scheduling", "finance", "training", "monitoring", "writing"]),
        z.object({ enabled: z.boolean(), approval: z.enum(["human", "maker_checker"]),
          // Capability Registry flags (decision 551); optional so older payloads still save,
          // normalizeGovernance fills read/review/draft=true and can_execute=false.
          can_read: z.boolean().optional(), can_review: z.boolean().optional(),
          can_draft: z.boolean().optional(), can_execute: z.boolean().optional(),
          allow_auto_publish: z.boolean(), allow_delete: z.boolean(), allow_financial_approval: z.boolean() }).strict()),
      // Dynamic custom registers: the general fail-closed AI capability policy.
      // Optional so older payloads still save (normalizeGovernance fills the
      // closed default, and set() preserves a stored policy the save omits);
      // strict, and keys must be register_keys, so nothing else can ride in.
      // Activation is explicit here only: enabled + the exact register_key.
      custom_registers: z.object({ enabled: z.boolean(),
        register_keys: z.array(z.string().regex(CUSTOM_REGISTER_KEY_PATTERN)).max(200) }).strict().optional(),
    }).strict(),
    automation: z.object({ enabled: z.boolean(), mode: z.enum(["simulate", "approve_each", "auto_limited"]),
      max_actions_per_hour: z.number().int().min(1).max(10000),
      require_approval_high_impact: z.boolean(), idempotency_required: z.boolean() }).strict(),
  }).strict().optional(),
  memory: z.object({
    session_ttl_hours: z.number().int().min(1).max(720),
    max_turns: z.number().int().min(1).max(50),
    max_sessions: z.number().int().min(1).max(100),
    context_turns: z.number().int().min(0).max(50),
    context_chars: z.number().int().min(0).max(60000),
    emergency_stop: z.boolean(),
    context_max_selection: z.number().int().min(0).max(500).default(100),
    clarification_enabled: z.boolean().default(true),
    proposals_enabled: z.boolean().default(true),
  }).strict().optional(),
}).strict();
// The state document carries read-only fields (usage, enabled, has_key, version, can_edit, updated_*); a client may
// round-trip the whole state back, so they are accepted here and stripped before the config door - never stored.
const putBody = configBody.extend({
  reason: z.string().trim().min(3).max(1000),
  usage: z.unknown().optional(), enabled: z.unknown().optional(), has_key: z.unknown().optional(),
  version: z.unknown().optional(), can_edit: z.unknown().optional(),
  updated_at: z.unknown().optional(), updated_by: z.unknown().optional(),
  semantic: z.unknown().optional(), visual: z.unknown().optional(), write: z.unknown().optional(),
  has_embeddings_key: z.unknown().optional(), embeddings_key_source: z.unknown().optional(),
  provider_fingerprints: z.unknown().optional(), provider_presets: z.unknown().optional(),
}).strict();
/** 9735: the semantic settings door (sources each off on their own, chunking knobs); saved through admin_set_ai_semantic. */
const semanticBody = z.object({
  sources: z.object({
    documents: z.boolean(),
    messages: z.boolean(),
    mail: z.boolean(),
    calendar: z.boolean(),
    dashboards: z.boolean(),
  }).strict(),
  embedding_dim: z.number().int().min(384).max(3072),
  chunk_chars: z.number().int().min(500).max(4000),
  chunk_overlap: z.number().int().min(0).max(400),
  max_candidates: z.number().int().min(1).max(100),
  min_score: z.number().min(0).max(1).default(0),
  emergency_stop: z.boolean().default(false),
}).strict();
const putSemanticBody = semanticBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict();
// 12411: the provider key slot also holds a Vertex service-account JSON or a Bedrock secret JSON,
// so its ceiling is 8192 (the sealed ciphertext ceiling in the database is raised to match); the
// embeddings slot holds a plain API key and keeps the original 500 ceiling.
const keyBody = z.object({ provider: z.enum(["local", "external"]), key: z.string().min(8).max(8192), reason: z.string().trim().min(3).max(1000) }).strict();
const embeddingsKeyBody = z.object({ provider: z.enum(["local", "external"]), key: z.string().min(8).max(500), reason: z.string().trim().min(3).max(1000) }).strict();
const clearKeyBody = z.object({ provider: z.enum(["local", "external"]), reason: z.string().trim().min(3).max(1000) }).strict();

export interface AiState extends Record<string, unknown> {
  enabled: boolean; access: "off" | "read" | "read_write"; features: Record<string, boolean>; can_edit: boolean;
  version?: number; has_key?: { local: boolean; external: boolean };
  has_embeddings_key?: { local: boolean; external: boolean };
  embeddings_key_source?: Record<AiProviderKind, "dedicated" | "provider_fallback" | "provider" | "none">;
  provider_fingerprints?: Record<AiProviderKind, string>;
  /** The one provider preset catalogue (AI_PROVIDER_PRESETS), served to the screen. */
  provider_presets?: readonly { key: string; kind: AiProviderKind; style: string; endpoint_url: string; region?: string; vertex_location?: string }[];
}

/** The imposed test fingerprint of one saved provider: SHA-256 of its canonical
 * saved configuration plus sealed-key presence (never the value). A test or
 * discovery must present exactly this fingerprint, so it can only ever probe
 * the saved configuration the admin is looking at — a stale screen, a draft,
 * or a config changed since the screen loaded is refused before any network
 * call. */
export function aiProviderFingerprint(kind: AiProviderKind, p: Record<string, unknown> | undefined,
  hasKey: boolean, hasEmbeddingsKey: boolean, keyEncHash = "", embeddingsKeyEncHash = ""): string {
  const fields = ["endpoint_url", "models", "default_model", "timeout_ms", "embeddings_model", "style",
    "region", "access_key_id", "vertex_project", "vertex_location", "embeddings_endpoint_url",
    "embeddings_key_fallback", "discovery_field_map", "speech_model", "tts_model", "tts_voice", "local_fallbacks"];
  // The sealed ciphertext hashes (never the values) bind the fingerprint to the exact
  // keys sealed: replacing a key changes the ciphertext and invalidates a prior test.
  const canonical: Record<string, unknown> = { kind, has_key: hasKey, has_embeddings_key: hasEmbeddingsKey,
    key_enc_sha256: keyEncHash, embeddings_key_enc_sha256: embeddingsKeyEncHash };
  for (const f of fields) canonical[f] = p?.[f] ?? null;
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}
export const encHash = (enc: string | null | undefined): string =>
  enc ? createHash("sha256").update(enc, "utf8").digest("hex") : "";
const fingerprintBody = z.object({
  provider: z.enum(["local", "external"]),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

/**
 * AI foundation (migration 1661, contract 0.15.1661). The configuration is the guarded setting ai.config (access off by
 * default: no read, no write); the provider keys are stored encrypted (the database only holds ciphertext, the API never
 * returns them); every call is a row of ai_calls (the per-use audit). The provider abstraction serves a local model on the
 * internal server or an external provider from the same Settings page; nothing leaves the network while external_allowed
 * is off. The model runs with the calling user's own permissions: a feature builds its prompt from rows the caller can
 * already see, and the client only sends text.
 */
@Injectable()
export class AiService {
  /** Item 138 circuit breaker state per provider kind (gateway-local). */
  private readonly breaker = new Map<string, { failures: number; opened_at: number | null }>();
  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly syslog: SyslogService,
    @Optional() private readonly registry81?: AiRegistry81Service,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** The AI Ask settings in force, read on every call so a change takes effect without a deploy. */
  async askSettings(): Promise<AiAskSettings> {
    const cfg = await this.one<{ ask?: Partial<AiAskSettings> }>(Prisma.sql`SELECT ai_cfg() AS r`);
    const ask = cfg.ask ?? {};
    return { ...AI_ASK_DEFAULTS, ...ask };
  }

  async state(): Promise<AiState> {
    const st = await this.one<AiState>(Prisma.sql`SELECT ai_state() AS r`);
    // 12411: the embeddings key slot presence and the source an embeddings call would use,
    // read from the same sealed door (presence only; the value never leaves the API).
    st.provider_presets = AI_PROVIDER_PRESETS;
    try {
      const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
      const has = { local: false, external: false };
      const keyHash = { local: "", external: "" }; const embHash = { local: "", external: "" };
      const source = {} as Record<AiProviderKind, "dedicated" | "provider_fallback" | "provider" | "none">;
      for (const kind of ["local", "external"] as const) {
        const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_embeddings_key_enc(${kind}::text) AS r`);
        has[kind] = Boolean(enc[0]?.r); embHash[kind] = encHash(enc[0]?.r);
        const kenc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_key_enc(${kind}::text) AS r`);
        keyHash[kind] = encHash(kenc[0]?.r);
        const p = cfg.providers[kind];
        source[kind] = has[kind] ? "dedicated"
          : p?.embeddings_endpoint_url ? (p.embeddings_key_fallback !== false && st.has_key?.[kind] ? "provider_fallback" : "none")
          : st.has_key?.[kind] ? "provider" : "none";
      }
      st.has_embeddings_key = has;
      st.embeddings_key_source = source;
      st.provider_fingerprints = {
        local: aiProviderFingerprint("local", cfg.providers.local as unknown as Record<string, unknown>, Boolean(st.has_key?.local), has.local, keyHash.local, embHash.local),
        external: aiProviderFingerprint("external", cfg.providers.external as unknown as Record<string, unknown>, Boolean(st.has_key?.external), has.external, keyHash.external, embHash.external),
      };
    } catch { /* pre-12411 database: the slot does not exist yet */ }
    return st;
  }

  /** Catalog surface (points 1-2): packages 13/38/43 in tab 4 of the one
   * connector catalog, with every provider preset (Bedrock and Vertex
   * included); OFF by default, presence only, never a secret. */
  async connectorCatalog(): Promise<Record<string, unknown>> {
    const st = await this.state();
    return { surface: "catalog", tab: 4, tab_key: "ai",
      label_en: "Artificial intelligence", label_ar: "الذكاء الاصطناعي",
      connectors: [
        { id: "ai_assistant", package: 13, tab: 4, default_enabled: false,
          settings_key: "integrations.connector.ai_assistant", screen: "/settings/ai" },
        { id: "ai_providers", package: 38, tab: 4, default_enabled: false,
          settings_key: "integrations.connector.ai_providers", screen: "/settings/ai" },
        { id: "voice_translation", package: 43, tab: 4, default_enabled: false,
          settings_key: "integrations.connector.voice_translation", screen: "/settings/ai" },
      ],
      provider_presets: AI_PROVIDER_PRESETS,
      access: st.access, enabled: st.enabled,
      has_key: st.has_key ?? { local: false, external: false },
      provider_fingerprints: st.provider_fingerprints ?? null };
  }

  /** Report Center surface (point 9): one row per AI package/provider
   * with live state and usage; no secret material, no prompt text. */
  async reportCenter(): Promise<Record<string, unknown>> {
    const st = await this.state();
    const rows = (["local", "external"] as const).map((kind) => ({
      connector: kind === "local" ? "ai_assistant" : "ai_providers",
      package: kind === "local" ? 13 : 38, tab: 4, provider: kind,
      access: st.access, enabled: st.enabled,
      has_key: Boolean(st.has_key?.[kind]),
      has_embeddings_key: Boolean(st.has_embeddings_key?.[kind]),
      fingerprint: st.provider_fingerprints?.[kind] ?? null,
    }));
    const activeProvider: AiProviderKind = st.provider === "external" ? "external" : "local";
    rows.push({ connector: "voice_translation", package: 43, tab: 4,
      provider: activeProvider, access: st.access, enabled: st.enabled,
      has_key: Boolean(st.has_key?.[activeProvider]),
      has_embeddings_key: false, fingerprint: null });
    return { surface: "report_center", rows, usage: st.usage ?? null,
      features: st.features };
  }

  /** Mobile summary surface (point 9) for the Connect mobile AI screen. */
  async mobileSummary(): Promise<Record<string, unknown>> {
    const st = await this.state();
    return { surface: "connectmobile", tab: 4, access: st.access,
      enabled: st.enabled, provider: st.provider === "external" ? "external" : "local",
      features: st.features,
      has_key: st.has_key ?? { local: false, external: false } };
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<AiState> {
    // A stored/older governance object missing the newer fields reads the default-on defaults (ARCH46-32);
    // an unknown section or field is still refused, never silently dropped.
    let input = raw;
    // Whether this save itself names the custom-register AI policy. A save
    // that omits it (an older client) must neither wipe an admin's stored
    // activation nor open the policy: the stored value is preserved below.
    let customPolicyNamed = false;
    if (raw && typeof raw === "object" && (raw as { governance?: unknown }).governance) {
      const govRaw = (raw as { governance: Record<string, unknown> }).governance;
      for (const [section, value] of Object.entries(govRaw)) {
        const known = AI_GOVERNANCE_DEFAULTS[section as keyof AiGovernance];
        if (!known || !value || typeof value !== "object")
          throw problems.validation([{ path: `/governance/${section}`, code: "invalid", message: "Unknown AI governance section." }]);
        for (const field of Object.keys(value as Record<string, unknown>))
          if (!(field in known))
            throw problems.validation([{ path: `/governance/${section}/${field}`, code: "invalid", message: "Unknown AI governance field." }]);
      }
      customPolicyNamed = !!(govRaw.capabilities as { custom_registers?: unknown } | undefined)?.custom_registers;
      input = { ...(raw as Record<string, unknown>), governance: normalizeGovernance(govRaw) };
    }
    const parsed = parse(putBody, input);
    const { reason, ...rest } = parsed;
    const body = { ...rest, usage: undefined, enabled: undefined, has_key: undefined, version: undefined, can_edit: undefined, updated_at: undefined, updated_by: undefined, semantic: undefined, visual: undefined, write: undefined, has_embeddings_key: undefined, embeddings_key_source: undefined, provider_fingerprints: undefined, provider_presets: undefined };
    for (const k of ['usage', 'enabled', 'has_key', 'version', 'can_edit', 'updated_at', 'updated_by', 'semantic', 'visual', 'write', 'has_embeddings_key', 'embeddings_key_source', 'provider_fingerprints', 'provider_presets'] as const) delete body[k];
    await this.access.requireAdmin("ai", "edit");
    for (const kind of ["local", "external"] as const) {
      const p = body.providers[kind];
      if (p.default_model && !p.models.includes(p.default_model)) throw problems.validation([{ path: `/providers/${kind}/default_model`, code: "invalid", message: "The default model is one of the model list." }]);
      const endpointError = p.endpoint_url ? await checkAiEndpoint(kind, p.endpoint_url) : null;
      if (endpointError) throw problems.validation([{ path: `/providers/${kind}/endpoint_url`, code: "invalid", message: `This endpoint is not allowed for the ${kind} provider (${endpointError}).` }]);
      const embError = p.embeddings_endpoint_url ? await checkAiEndpoint(kind, p.embeddings_endpoint_url) : null;
      if (embError) throw problems.validation([{ path: `/providers/${kind}/embeddings_endpoint_url`, code: "invalid", message: `This embeddings endpoint is not allowed for the ${kind} provider (${embError}).` }]);
    }
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // No-wipe union save: a section or switch the client omitted (an older client that predates it)
    // keeps its stored value; only an explicit value in this save changes it.
    const cur = await this.one<AiConfig & { ask?: Partial<AiAskSettings>; governance?: unknown; memory?: Partial<AiMemorySettings> }>(Prisma.sql`SELECT ai_cfg() AS r`);
    const governance = normalizeGovernance(body.governance ?? cur.governance);
    if (body.governance && !customPolicyNamed)
      governance.capabilities.custom_registers =
        normalizeGovernance(cur.governance).capabilities.custom_registers;
    const govErrors = validateGovernance(governance);
    if (govErrors.length) throw problems.validation(govErrors.map((m) => ({ path: "/governance", code: "invalid", message: m })));
    // Evaluation activation gate (8403): while gate_on_change + block_on_fail are on, changing the
    // provider, a default model or the prompt/agent version needs a passing recorded evaluation
    // run for exactly that candidate fingerprint; otherwise activation is blocked (422).
    if (governance.evaluation.enabled && governance.evaluation.gate_on_change && governance.evaluation.block_on_fail) {
      const curGov = normalizeGovernance(cur.governance);
      const before = candidateFingerprint({ provider: cur.provider, local_model: cur.providers.local.default_model, external_model: cur.providers.external.default_model, prompt_version: curGov.versioning.prompt_version, agent_version: curGov.versioning.agent_version });
      const after = candidateFingerprint({ provider: body.provider, local_model: body.providers.local.default_model, external_model: body.providers.external.default_model, prompt_version: governance.versioning.prompt_version, agent_version: governance.versioning.agent_version });
      if (before !== after) {
        const latest = await this.one<{ gate: string; total?: number; passed?: number; pass_rate?: number;
          by_category?: { category: string; total: number; passed: number; pass_rate: number }[] } | null>(
          Prisma.sql`SELECT ai_eval_latest(${after}::text) AS r`);
        if (!latest || latest.gate !== "pass")
          throw new ProblemException(422, "validation_failed", { detail: "Evaluation gate: run the golden sets against this candidate (POST /settings/ai/eval with candidate) and pass before activating a model/prompt/provider change." });
        // Item 81: while the layer is on, the candidate run must also clear
        // the overall + per-category thresholds (citations/refusal/RLS/masking).
        if (this.registry81) {
          const refusal = candidateGate81(await this.registry81.settings(), {
            gate: latest.gate, total: latest.total ?? 0, passed: latest.passed ?? 0,
            pass_rate: Number(latest.pass_rate ?? 0), by_category: latest.by_category ?? [],
          });
          if (refusal) throw new ProblemException(422, "validation_failed", { detail: `Evaluation gate (item 81): ${refusal}.` });
        }
      }
    }
    const keepAdapter = (kind: "local" | "external") => {
      const p = body.providers[kind]; const c = cur.providers?.[kind];
      return {
        ...p,
        embeddings_model: p.embeddings_model ?? c?.embeddings_model ?? "",
        style: p.style ?? c?.style ?? "",
        region: p.region ?? c?.region ?? "",
        access_key_id: p.access_key_id ?? c?.access_key_id ?? "",
        vertex_project: p.vertex_project ?? c?.vertex_project ?? "",
        vertex_location: p.vertex_location ?? c?.vertex_location ?? "",
        embeddings_endpoint_url: p.embeddings_endpoint_url ?? c?.embeddings_endpoint_url ?? "",
        embeddings_key_fallback: p.embeddings_key_fallback ?? c?.embeddings_key_fallback ?? true,
        discovery_field_map: p.discovery_field_map ?? c?.discovery_field_map ?? {},
        speech_model: p.speech_model ?? c?.speech_model ?? "",
        tts_model: p.tts_model ?? c?.tts_model ?? "",
        tts_voice: p.tts_voice ?? c?.tts_voice ?? "",
        local_fallbacks: p.local_fallbacks ?? c?.local_fallbacks ?? [],
      };
    };
    const providers = { local: keepAdapter("local"), external: keepAdapter("external") };
    const features = Object.fromEntries(FEATURES.map((f) => [f, body.features[f] ?? cur.features?.[f] ?? false]));
    const full = {
      ...body, providers, features,
      ask: body.ask ?? { ...AI_ASK_DEFAULTS, ...(cur.ask ?? {}) },
      governance,
      memory: body.memory ?? { ...AI_MEMORY_DEFAULTS, ...(cur.memory ?? {}) },
    };
    // Activation gate (packages 13/38/43): switching AI on (or saving while on)
    // needs a recent successful Test Connection for the exact fingerprint of
    // every provider/door this save would use — chat for the active provider
    // (and the fallback provider while fallback would reach it), speech while
    // the speech feature is on, embeddings while semantic_index is on. Any
    // provider/key change since the test changes the fingerprint and the
    // save is refused until the admin tests the saved configuration again.
    if (body.access !== "off") {
      const { keys, embeddingsKeys, keyHashes, embeddingsKeyHashes } = await this.connection();
      const fpOf = (kind: AiProviderKind) => aiProviderFingerprint(kind,
        providers[kind] as unknown as Record<string, unknown>,
        Boolean(keys[kind]), Boolean(embeddingsKeys[kind]), keyHashes[kind], embeddingsKeyHashes[kind]);
      const need: { kind: AiProviderKind; door: string }[] = [{ kind: body.provider, door: "chat" }];
      const other: AiProviderKind = body.provider === "local" ? "external" : "local";
      if (body.fallback && providers[other].endpoint_url && (other !== "external" || body.external_allowed))
        need.push({ kind: other, door: "chat" });
      if (features.speech) need.push({ kind: body.provider, door: "speech" });
      if (features.semantic_index) need.push({ kind: body.provider, door: "embeddings" });
      for (const n of need) {
        if (!(await this.providerTestOk(n.kind, n.door, fpOf(n.kind))))
          throw new ProblemException(422, "validation_failed", { detail: `Test the ${n.kind} provider (${n.door}) successfully on the saved configuration before switching AI on; the configuration or key changed since the last successful test, or no test has run yet.` });
      }
    }
    return this.one(Prisma.sql`SELECT admin_set_ai_config(${JSON.stringify(full)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** 9735: saves the semantic settings (the per-source doors and chunking knobs) through the guarded door. */
  async setSemantic(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const { reason, ...body } = parse(putSemanticBody, raw);
    await this.access.requireAdmin("ai", "edit");
    if (body.chunk_overlap >= body.chunk_chars) throw problems.validation([{ path: "/chunk_overlap", code: "invalid", message: "The overlap stays below the chunk size." }]);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_ai_semantic(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** 12234 (ISDP-09): saves the visual-inspection settings through the guarded door (reason, If-Match, step-up, audit). */
  async setVisual(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const body = parse(visualSettingsBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const { reason, ...settings } = body;
    await this.access.requireAdmin("ai", "edit");
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_ai_visual(${JSON.stringify(settings)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  /** Fingerprint gate on every key door (packages 13/38/43): a key
   * set/clear first switches AI access OFF and deletes the provider's
   * recorded test proofs (ai_key_change_gate), so no key ever changes
   * under a running configuration; re-enabling needs a fresh Test on
   * the new fingerprint. Fail-closed: if the key write then fails, AI
   * stays off. */
  private async keyChangeGate(provider: string, reason: string): Promise<void> {
    await this.one(Prisma.sql`SELECT ai_key_change_gate(${provider}::text, ${reason}::text) AS r`);
  }

  async setKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    await this.keyChangeGate(b.provider, b.reason);
    const key = this.encKey();
    const r = await this.one<AiState>(Prisma.sql`SELECT admin_set_ai_key(${b.provider}::text, ${encryptSecret(key, "ai_provider", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
    clearVertexTokenCache(); // a replaced sealed key must never ride a cached token
    return r;
  }

  /** 12411: delete the sealed provider key of one provider (admin + step-up, audited without the
   * value; the sealed row is deleted, so no later call can send it). The embeddings key slot is
   * untouched, exactly as clearing the embeddings key never touches this slot. */
  async clearKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(clearKeyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    await this.keyChangeGate(b.provider, b.reason);
    await this.one(Prisma.sql`SELECT admin_clear_ai_key(${b.provider}::text, ${b.reason}::text) AS r`);
    clearVertexTokenCache();
    return this.state();
  }

  /** 12411: set or replace the independent sealed embeddings key of one provider (admin + step-up, audited). */
  async setEmbeddingsKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(embeddingsKeyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    await this.keyChangeGate(b.provider, b.reason);
    const key = this.encKey();
    await this.one(Prisma.sql`SELECT admin_set_ai_embeddings_key(${b.provider}::text, ${encryptSecret(key, "ai_embeddings_key", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
    return this.state();
  }

  /** 12411: clear the embeddings key of one provider (admin + step-up, audited; the sealed row is deleted). */
  async clearEmbeddingsKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(clearKeyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    await this.keyChangeGate(b.provider, b.reason);
    await this.one(Prisma.sql`SELECT admin_clear_ai_embeddings_key(${b.provider}::text, ${b.reason}::text) AS r`);
    return this.state();
  }

  /** Imposed fingerprint gate for every probe door (test/discovery/embeddings/
   * speech): the presented fingerprint must equal the saved provider's. */
  private requireFingerprint(kind: AiProviderKind, cfg: AiConfig,
    keys: Record<AiProviderKind, string | null>, embeddingsKeys: Record<AiProviderKind, string | null>,
    presented: string, keyHashes?: Record<AiProviderKind, string>, embeddingsKeyHashes?: Record<AiProviderKind, string>): string {
    const expected = aiProviderFingerprint(kind, cfg.providers[kind] as unknown as Record<string, unknown>,
      Boolean(keys[kind]), Boolean(embeddingsKeys[kind]), keyHashes?.[kind] ?? "", embeddingsKeyHashes?.[kind] ?? "");
    const a = Buffer.from(expected); const b = Buffer.from(presented);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw problems.validation([{ path: "/fingerprint", code: "invalid",
        message: "The saved provider configuration changed since this screen loaded. Reload, save, then test." }]);
    return expected;
  }

  /** Record one successful probe against its exact fingerprint (the activation
   * gate reads it back; any later config/key change changes the fingerprint). */
  private async recordProviderTest(kind: AiProviderKind, door: string, fingerprint: string): Promise<void> {
    await this.one(Prisma.sql`SELECT admin_record_ai_provider_test(${kind}::text, ${door}::text, ${fingerprint}::text) AS r`);
  }
  private async providerTestOk(kind: AiProviderKind, door: string, fingerprint: string): Promise<boolean> {
    try {
      return await this.one<boolean>(Prisma.sql`SELECT ai_provider_test_ok(${kind}::text, ${door}::text, ${fingerprint}::text) AS r`);
    } catch { return false; }
  }
  /** Dead-letter: an exhausted provider call is emitted once to the sole
   * automation_event_outbox (dedupe = the call dedupe key / call id), with
   * counts and the error code only — never prompt text, never a secret. */
  private async deadLetter(feature: string, kind: string, model: string, attempts: number,
    errorCode: string, callId: string, dedupeKey: string | null): Promise<void> {
    const dedupe = dedupeKey || callId;
    try {
      await this.one(Prisma.sql`SELECT automation_emit_event('ai'::text, 'provider_dead_letter'::text,
        ${JSON.stringify({ occurrence_key: `ai-dead:${dedupe}`, feature, provider: kind, model,
          attempts, error_code: errorCode.slice(0, 60), ai_call_id: callId, can_execute: false })}::jsonb,
        ${`ai-dead:${dedupe}`}::text) AS r`);
    } catch { /* outbox intake off / not yet migrated: the ai_calls error row stays the log */ }
  }

  /** 12411: one fixed embeddings ping against the saved provider (admin + step-up, external lock
   * and the hard cost cap bind it like the connection test). Reports dimensions only, no vector. */
  async testEmbeddings(auth: AuthContext, raw: unknown): Promise<{ ok: true; provider: AiProviderKind; model: string; source: string; dimensions: number; ms: number; fingerprint: string }> {
    const b = parse(fingerprintBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const { cfg, keys, embeddingsKeys, keyHashes, embeddingsKeyHashes } = await this.connection();
    const fingerprint = this.requireFingerprint(b.provider, cfg, keys, embeddingsKeys, b.fingerprint, keyHashes, embeddingsKeyHashes);
    const p = cfg.providers[b.provider];
    const model = p?.embeddings_model ?? "";
    if (!p?.endpoint_url || !model) throw problems.validation([{ path: `/providers/${b.provider}`, code: "invalid", message: "Save an endpoint and an embeddings model first." }]);
    if (b.provider === "external" && !cfg.external_allowed) throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    await this.hardCostGate(await this.platformSettings(), await this.governanceSettings(), b.provider, model, 64, 0);
    const started = Date.now();
    const reply = await callEmbeddings(b.provider, p, model, keys[b.provider], "ping", embeddingsKeys[b.provider]);
    await this.recordProviderTest(b.provider, "embeddings", fingerprint);
    const source = embeddingsKeys[b.provider] ? "dedicated" : p.embeddings_endpoint_url ? "provider_fallback" : "provider";
    return { ok: true, provider: b.provider, model, source, dimensions: reply.vector.length, ms: Date.now() - started, fingerprint };
  }

  /** 12411: the saved provider's own model list, live from its discovery door (admin + step-up,
   * external lock applies). Names only; saving them stays the admin's explicit config save. */
  async discoverModels(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(fingerprintBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const { cfg, keys, embeddingsKeys, keyHashes, embeddingsKeyHashes } = await this.connection();
    const fingerprint = this.requireFingerprint(b.provider, cfg, keys, embeddingsKeys, b.fingerprint, keyHashes, embeddingsKeyHashes);
    const p = cfg.providers[b.provider];
    if (!p?.endpoint_url) throw problems.validation([{ path: `/providers/${b.provider}`, code: "invalid", message: "Save an endpoint first." }]);
    if (b.provider === "external" && !cfg.external_allowed) throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    const started = Date.now();
    const r = await discoverProviderModels(b.provider, p, keys[b.provider]);
    // Inbound applied locally: the field-mapped catalogue is upserted through
    // its definer door (FK to the provider catalogue, stale-marking the models
    // the provider no longer lists, conflicts reported above, never merged).
    // Saving the chosen models into the config stays the admin's explicit save.
    let applied: unknown;
    try {
      applied = await this.one(Prisma.sql`SELECT admin_apply_ai_discovered_models(${b.provider}::text, ${r.style}::text, ${JSON.stringify(r.catalogue)}::jsonb) AS r`);
    } catch { applied = { applied: false, reason: "catalogue door unavailable" }; }
    await this.recordProviderTest(b.provider, "discovery", fingerprint);
    return { ok: true, provider: b.provider, style: r.style, models: r.models, catalogue: r.catalogue,
      conflicts: r.conflicts, pages: r.pages, truncated: r.truncated, applied, fingerprint,
      ms: Date.now() - started };
  }

  /** Connection test for one saved provider (admin + step-up): a fixed ping with no workspace data, so it may run
   * before the mode is switched on. The external lock still applies: nothing leaves the network while it is off. */
  async testConnection(auth: AuthContext, raw: unknown): Promise<{ ok: true; provider: AiProviderKind; style: string; model: string; ms: number; fingerprint: string }> {
    const b = parse(fingerprintBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const { cfg, keys, embeddingsKeys, keyHashes, embeddingsKeyHashes } = await this.connection();
    const fingerprint = this.requireFingerprint(b.provider, cfg, keys, embeddingsKeys, b.fingerprint, keyHashes, embeddingsKeyHashes);
    const p = cfg.providers[b.provider];
    const model = providerModel(p);
    if (!p?.endpoint_url || !model) throw problems.validation([{ path: `/providers/${b.provider}`, code: "invalid", message: "Save an endpoint and a default model first." }]);
    if (b.provider === "external" && !cfg.external_allowed) throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    // The hard daily cost cap binds the connection ping too (99987): a configured cap is never
    // bypassed by testing, and an external ping with a cap but no price is refused like any call.
    await this.hardCostGate(await this.platformSettings(), await this.governanceSettings(), b.provider, model, 64, 64);
    const started = Date.now();
    await callModel(b.provider, p, model, keys[b.provider], "Reply with the single word: OK");
    await this.recordProviderTest(b.provider, "chat", fingerprint);
    return { ok: true, provider: b.provider, style: aiProviderStyleOf(p), model, ms: Date.now() - started, fingerprint };
  }


  /** Package 43 speech gate: feature switch OFF by default, ai.view, external lock. */
  private async speechContext(feature: "speech" | "live_translation") {
    await this.assertFeatureOn(feature);
    const { cfg, keys } = await this.connection();
    const kind = cfg.provider;
    if (kind === "external" && !cfg.external_allowed)
      throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    return { cfg, keys, kind, p: cfg.providers[kind] };
  }

  /** Package 43: transcribe (or translate to English) one voice note / meeting audio.
   * Local fallbacks are tried for speech exactly like chat; a named voice note /
   * meeting is actually persisted through its own guarded door
   * (voice_transcript_set / meeting_transcript_add), never only echoed. */
  async transcribe(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      audio_base64: z.string().min(1).max(36_000_000),
      file_name: z.string().max(120).default("audio.webm"),
      content_type: z.string().max(80).default("audio/webm"),
      language: z.string().max(10).optional(),
      translate: z.boolean().default(false),
      meeting_id: z.string().uuid().optional(),
      voice_note_id: z.string().uuid().optional(),
      consent_all_participants: z.boolean().default(false),
      segment_field_map: z.record(z.string(), z.string()).optional()
        .refine((m) => m === undefined || validSegmentFieldMap(m),
          { message: "Segment field map targets are speaker/start_s/text with plain dot paths." }),
    }).strict(), raw);
    const { cfg, keys, kind, p } = await this.speechContext("speech");
    const model = p.speech_model || cfg.providers.local.speech_model || "";
    if (!model || !providerAttemptEndpoints(kind, cfg.fallback, cfg.providers).length)
      throw problems.validation([{ path: `/providers/${kind}/speech_model`, code: "invalid", message: "Save an endpoint and a speech model first." }]);
    const bytes = Buffer.from(b.audio_base64, "base64");
    if (!bytes.length || bytes.length > 25 * 1024 * 1024)
      throw problems.validation([{ path: "/audio_base64", code: "invalid", message: "Audio must be 1 byte to 25 MB." }]);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin('speech'::text, ${kind}::text, ${model}::text, ${bytes.length}::int, ${''}::text) AS r`);
    let r: Awaited<ReturnType<typeof callTranscribe>> | null = null;
    let usedKind = kind; let usedModel = model; let lastErr: unknown = null;
    for (const a of providerAttemptEndpoints(kind, cfg.fallback, cfg.providers)) {
      if (a.kind === "external" && !cfg.external_allowed) continue;
      const ap = { ...cfg.providers[a.kind], endpoint_url: a.endpoint_url };
      const am = ap.speech_model || model;
      if (!am) continue;
      try {
        r = await callTranscribe(a.kind, ap, am, keys[a.kind], {
          bytes, fileName: b.file_name, contentType: b.content_type, language: b.language, translate: b.translate,
        });
        usedKind = a.kind; usedModel = am; break;
      } catch (e) { lastErr = e; }
    }
    if (!r) {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'error'::text, ${0}::int, ${'speech_failed'}::text, ${null}::text)`);
      await this.deadLetter("speech", kind, model, (lastErr as { attempts?: number })?.attempts ?? 1,
        lastErr instanceof Error ? lastErr.message : "speech_failed", callId, (lastErr as { dedupeKey?: string })?.dedupeKey ?? null);
      throw lastErr instanceof Error ? lastErr : new ProblemException(502, "internal_error", { detail: "The speech model could not be reached." });
    }
    // Persist/link through the owning doors (FK + participant/target checks
    // inside them); a refused link fails the call instead of echoing ids.
    let persistedVoice: unknown = null; let persistedMeeting: unknown = null;
    try {
      if (b.voice_note_id)
        persistedVoice = await this.one(Prisma.sql`SELECT voice_transcript_set(${b.voice_note_id}::uuid, ${r.text.slice(0, 4000)}::text) AS r`);
      if (b.meeting_id) {
        // Inbound engine (point 6): custom segment field map, duplicate
        // speaker+start conflicts reported (first kept), and pages of at
        // most 2000 applied until exhausted — no transcript truncation.
        const mapped = mapTranscriptSegments(
          transcriptSegments(r.text) as unknown as Record<string, unknown>[], b.segment_field_map);
        const pages = segmentPages(mapped.segments, 2000);
        let last: unknown = null;
        for (const page of pages) {
          if (!page.length) continue;
          last = await this.one(Prisma.sql`SELECT meeting_transcript_add(${b.meeting_id}::uuid, ${r.language ?? b.language ?? ''}::text, ${JSON.stringify({ all_participants_consented: b.consent_all_participants })}::jsonb, ${JSON.stringify(page)}::jsonb) AS r`);
        }
        persistedMeeting = { artifact: last, segments: mapped.segments.length,
          pages: pages.filter((pg) => pg.length).length,
          conflicts: mapped.conflicts, rejected: mapped.rejected };
      }
    } catch (e) {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${usedKind}::text, ${usedModel}::text, 'error'::text, ${0}::int, ${'speech_link_failed'}::text, ${null}::text)`);
      throw e;
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${usedKind}::text, ${usedModel}::text, 'ok'::text, ${Buffer.byteLength(r.text)}::int, ${null}::text, ${null}::text)`);
    return { text: r.text, language: r.language, model: usedModel, provider: usedKind, attempts: r.attempts, ai_call_id: callId,
      meeting_id: b.meeting_id ?? null, voice_note_id: b.voice_note_id ?? null,
      persisted: { voice_note: persistedVoice, meeting_artifact: persistedMeeting,
        voice_note_truncated: Boolean(b.voice_note_id && r.text.length > 4000) } };
  }

  /** Package 43: synthesize speech (TTS) for a text; local fallbacks apply. */
  async synthesize(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      text: z.string().trim().min(1).max(4000), voice: z.string().max(60).optional(),
    }).strict(), raw);
    const { cfg, keys, kind, p } = await this.speechContext("speech");
    const model = p.tts_model || cfg.providers.local.tts_model || "";
    if (!model || !providerAttemptEndpoints(kind, cfg.fallback, cfg.providers).length)
      throw problems.validation([{ path: `/providers/${kind}/tts_model`, code: "invalid", message: "Save an endpoint and a TTS model first." }]);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin('speech'::text, ${kind}::text, ${model}::text, ${Buffer.byteLength(b.text)}::int, ${''}::text) AS r`);
    let r: Awaited<ReturnType<typeof callSpeech>> | null = null;
    let usedKind = kind; let usedModel = model; let lastErr: unknown = null;
    for (const a of providerAttemptEndpoints(kind, cfg.fallback, cfg.providers)) {
      if (a.kind === "external" && !cfg.external_allowed) continue;
      const ap = { ...cfg.providers[a.kind], endpoint_url: a.endpoint_url };
      const am = ap.tts_model || model;
      if (!am) continue;
      try {
        r = await callSpeech(a.kind, ap, am, keys[a.kind], { text: b.text, voice: b.voice });
        usedKind = a.kind; usedModel = am; break;
      } catch (e) { lastErr = e; }
    }
    if (!r) {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'error'::text, ${0}::int, ${'speech_failed'}::text, ${null}::text)`);
      await this.deadLetter("speech", kind, model, (lastErr as { attempts?: number })?.attempts ?? 1,
        lastErr instanceof Error ? lastErr.message : "speech_failed", callId, (lastErr as { dedupeKey?: string })?.dedupeKey ?? null);
      throw lastErr instanceof Error ? lastErr : new ProblemException(502, "internal_error", { detail: "The speech model could not be reached." });
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${usedKind}::text, ${usedModel}::text, 'ok'::text, ${r.audio.length}::int, ${null}::text, ${null}::text)`);
    return { audio_base64: r.audio.toString("base64"), content_type: r.contentType,
      model: usedModel, provider: usedKind, attempts: r.attempts, ai_call_id: callId };
  }

  /** Package 43: live text translation through the configured chat model. */
  async translateLive(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      text: z.string().trim().min(1).max(20000), target_language: z.string().trim().min(2).max(10),
    }).strict(), raw);
    await this.speechContext("live_translation");
    const r = await this.runFeature("live_translation", translatePrompt(b.text, b.target_language), [], []);
    return { text: r.text.trim(), target_language: b.target_language, ai_call_id: r.id };
  }

  /** Package 43: speech Test Connection (admin + step-up) on the saved configuration. */
  async testSpeech(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(fingerprintBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const { cfg, keys, embeddingsKeys, keyHashes, embeddingsKeyHashes } = await this.connection();
    const fingerprint = this.requireFingerprint(b.provider, cfg, keys, embeddingsKeys, b.fingerprint, keyHashes, embeddingsKeyHashes);
    const p = cfg.providers[b.provider];
    if (!p?.endpoint_url || !p.speech_model)
      throw problems.validation([{ path: `/providers/${b.provider}/speech_model`, code: "invalid", message: "Save an endpoint and a speech model first." }]);
    if (b.provider === "external" && !cfg.external_allowed)
      throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    const started = Date.now();
    // 0.1s of silence (WAV header + samples) proves the real transcription door.
    const samples = Buffer.alloc(3200); // 0.1s of 16kHz 16-bit mono silence
    const wav = Buffer.alloc(44 + samples.length);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + samples.length, 4); wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples.length, 40);
    samples.copy(wav, 44);
    await callTranscribe(b.provider, p, p.speech_model, keys[b.provider],
      { bytes: wav, fileName: "probe.wav", contentType: "audio/wav" }).catch((e: Error) => {
        if (/empty reply/.test(e.message)) return null; // door answered, silence has no text
        throw e;
      });
    await this.recordProviderTest(b.provider, "speech", fingerprint);
    return { ok: true, provider: b.provider, model: p.speech_model, ms: Date.now() - started, fingerprint };
  }

  /** Packages 13/38: delete the complete AI configuration from the screen
   * (config + provider keys + embeddings keys, access OFF, audited). */
  async deleteConfig(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    await this.one(Prisma.sql`SELECT admin_delete_ai_config(${b.reason}::text) AS r`);
    clearVertexTokenCache();
    return this.state();
  }

  async callsOfDay(day: string | undefined): Promise<{ items: unknown[] }> {
    await this.access.requireAdmin("ai", "edit");
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw problems.validation([{ path: "/day", code: "invalid", message: "A date." }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_calls_of_day(${day ?? null}::date) AS r`) };
  }

  /** The AI platform settings in force (ai.reader.platform, 9587); off by default, safe-degraded if absent. */
  async platformSettings(): Promise<AiPlatformSettings> {
    try {
      const cfg = await this.one<{ platform?: unknown } | null>(Prisma.sql`SELECT ai_reader_cfg() AS r`);
      return normalizePlatform(cfg?.platform);
    } catch {
      // Fail-closed: an unreadable platform config refuses every provider
      // (deterministic fallback only), never the inert cloud-allowed default.
      return normalizePlatform({ privacy_mode: "disabled" });
    }
  }

  /** Per-1k price for one provider/model: the registry entry when priced, else the platform estimate. */
  private costPer1k(gov: AiGovernance, platform: AiPlatformSettings, kind: AiProviderKind, model: string): number {
    const entry = gov.registry.entries.find((e) => e.provider === kind && e.model.toLowerCase() === model.toLowerCase());
    return entry && (entry.input_cost_per_1k + entry.output_cost_per_1k) > 0
      ? entry.input_cost_per_1k + entry.output_cost_per_1k : platform.limits.estimated_cost_per_1k_tokens;
  }

  /**
   * The hard daily cost cap (99987), checked before a model call starts against the durable
   * ai_calls cost ledger (never an in-process counter): spend + this call's estimate (request
   * bytes + the response allowance) may not pass limits.max_cost_per_day. An external call with
   * a cap set but no price configured is refused, because the cap could not be enforced.
   * Returns the estimate, or 0 while no cap is configured.
   */
  private async hardCostGate(platform: AiPlatformSettings, gov: AiGovernance, kind: AiProviderKind, model: string,
    requestBytes: number, responseAllowanceBytes: number): Promise<number> {
    return this.hardCostGateAll(platform, gov, [{ kind, model }], requestBytes, responseAllowanceBytes);
  }

  /**
   * The same hard cap over every provider a call may actually reach, fallback included: an
   * external fallback with a cap set but no price is refused before the first attempt (never
   * discovered after the local attempt fails), and the estimate prices the worst case --
   * the request sent per attempt at the dearest reachable provider.
   */
  private async hardCostGateAll(platform: AiPlatformSettings, gov: AiGovernance,
    attempts: { kind: AiProviderKind; model: string }[],
    requestBytes: number, responseAllowanceBytes: number): Promise<number> {
    const limit = platform.limits.max_cost_per_day;
    const monthLimit = platform.limits.max_cost_per_month;
    if ((limit <= 0 && monthLimit <= 0) || !attempts.length) return 0;
    const prices = attempts.map((a) => this.costPer1k(gov, platform, a.kind, a.model));
    if (attempts.some((a, i) => a.kind === "external" && prices[i]! <= 0))
      throw new ProblemException(403, "action_forbidden", { detail: "AI cost hard cap is set but no cost price is configured for the external model (registry entry or estimated cost per 1k tokens); the call is refused because the cap cannot be enforced." });
    const estimate = worstCaseCallEstimate(requestBytes, responseAllowanceBytes, prices);
    // ARCH46-25: daily and monthly caps, each removable (0) and raisable in Settings > AI;
    // crossing either refuses before the call, with an alert/audit row in the System Log.
    const periods = [
      { period: "daily" as const, limit, spent: limit > 0 ? (await aiCostSpentToday(this.db)).spent : 0 },
      { period: "monthly" as const, limit: monthLimit, spent: monthLimit > 0 ? (await aiCostSpentThisMonth(this.db)).spent : 0 },
    ];
    for (const c of periods) {
      const refused = hardCostRefusal(c.spent, estimate, c.limit, c.period);
      if (refused) {
        await this.syslog.write("warn", "ai_cost_cap_reached", { period: c.period, spent: c.spent, estimate, limit: c.limit });
        throw new ProblemException(429, "rate_limited", { detail: refused, commit: true });
      }
      if (c.limit > 0 && c.spent + estimate >= (c.limit * platform.limits.alert_at_pct) / 100)
        await this.syslog.write("warn", "ai_cost_cap_alert", { period: c.period, spent: c.spent, estimate, limit: c.limit, alert_at_pct: platform.limits.alert_at_pct });
    }
    return estimate;
  }

  /** PLAN14-10 pre-flight: once the durable daily cost cap is already spent, an AI-door question is
   * refused before any record is read or any model call starts; the exact estimate still binds at
   * call time in hardCostGateAll. No cap configured (0) never blocks here. */
  async assertCostHeadroom(): Promise<void> {
    const platform = await this.platformSettings();
    const limit = platform.limits.max_cost_per_day;
    const monthLimit = platform.limits.max_cost_per_month;
    // ARCH46-25: alert/audit on the pre-flight refusal too, same System Log event the
    // call-time gate writes, whichever door (AI, Ask, Connect) asked first. commit:true
    // so the audit row survives the refused request's rollback.
    const dailySpent = limit > 0 ? (await aiCostSpentToday(this.db)).spent : 0;
    if (limit > 0 && dailySpent >= limit) {
      await this.syslog.write("warn", "ai_cost_cap_reached", { period: "daily", spent: dailySpent, limit, preflight: true });
      throw new ProblemException(429, "rate_limited", { detail: "AI daily cost hard cap is reached; the question was not read or run.", commit: true });
    }
    const monthSpent = monthLimit > 0 ? (await aiCostSpentThisMonth(this.db)).spent : 0;
    if (monthLimit > 0 && monthSpent >= monthLimit) {
      await this.syslog.write("warn", "ai_cost_cap_reached", { period: "monthly", spent: monthSpent, limit: monthLimit, preflight: true });
      throw new ProblemException(429, "rate_limited", { detail: "AI monthly cost hard cap is reached; the question was not read or run.", commit: true });
    }
  }

  /** Stamps the settled estimated cost on the call's audit row (the durable ledger, 99987). */
  private async recordCallCost(callId: string, cost: number): Promise<void> {
    if (cost > 0) await this.db.tx.$executeRaw(Prisma.sql`SELECT public.ai_call_cost_set(${callId}::uuid, ${cost}::numeric)`);
  }

  /** The governance settings in force (9937), read on every call; on by default (ARCH46-32), an admin can switch a section off. */
  async governanceSettings(): Promise<AiGovernance> {
    const cfg = await this.one<{ governance?: unknown }>(Prisma.sql`SELECT ai_cfg() AS r`);
    return normalizeGovernance(cfg.governance);
  }

  /** Usage/cost/latency observability over the existing ai_calls audit of one day (admin; gated). */
  async analytics(day: string | undefined) {
    const gov = await this.governanceSettings();
    if (!gov.analytics.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI usage analytics is off (Settings > AI > governance)." });
    const { items } = await this.callsOfDay(day);
    return usageAnalytics(gov, items as Parameters<typeof usageAnalytics>[1]);
  }

  /** Feedback loop: rate one of the caller's own AI calls, with an optional correction (gated). */
  async feedback(raw: unknown) {
    const b = parse(z.object({
      call_id: z.string().uuid(), rating: z.enum(["up", "down"]),
      reason: z.string().trim().max(1000).optional(), correction: z.string().trim().max(2000).optional(),
    }).strict(), raw);
    const gov = await this.governanceSettings();
    if (!gov.feedback.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI feedback is off (Settings > AI > governance)." });
    if (b.rating === "down" && gov.feedback.require_reason_for_negative && !(b.reason && b.reason.length >= 3))
      throw problems.validation([{ path: "/reason", code: "invalid", message: "A reason is required for a negative rating." }]);
    if (b.correction && !gov.feedback.allow_correction)
      throw problems.validation([{ path: "/correction", code: "invalid", message: "Corrections are off in the AI feedback settings." }]);
    await this.one(Prisma.sql`SELECT ai_feedback_add(${b.call_id}::uuid, ${b.rating}::text, ${b.reason ?? null}::text, ${b.correction ?? null}::text) AS r`);
    const rows = await this.one<{ rating: string }[]>(Prisma.sql`SELECT ai_feedback_summary() AS r`);
    return { ok: true, summary: feedbackSummary(gov, rows) };
  }

  /** Correction feedback as draft golden cases for the evaluation sets (admin; gated by feed_eval). */
  async feedbackCandidates() {
    await this.access.requireAdmin("ai", "edit");
    const gov = await this.governanceSettings();
    if (!gov.feedback.enabled || !gov.feedback.feed_eval)
      throw new ProblemException(403, "action_forbidden", { detail: "AI feedback-to-evaluation is off (Settings > AI > governance)." });
    const rows = await this.one<Parameters<typeof feedbackEvalCandidates>[0]>(Prisma.sql`SELECT ai_feedback_candidates(${gov.feedback.retention_days}::int) AS r`);
    return { items: feedbackEvalCandidates(rows) };
  }

  /** Knowledge-source governance status: lifecycle state, stale/conflict detection, de-indexed kinds (admin). */
  async knowledgeStatus() {
    await this.access.requireAdmin("ai", "edit");
    const gov = await this.governanceSettings();
    if (!gov.knowledge.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI knowledge governance is off (Settings > AI > governance)." });
    return knowledgeStatus(gov);
  }

  /** Citation freshness stamp for one source kind, or null while knowledge governance is off. */
  async citationStamp(kind: string) {
    return citationFreshness(await this.governanceSettings(), kind);
  }

  /** Routing simulation (8407): the decision a call would take, without calling a model (admin). */
  async routingSimulate(raw: unknown) {
    const b = parse(z.object({
      feature: z.enum(FEATURES), language: z.enum(["ar", "en"]).optional(),
      sensitivity: z.enum(["public", "internal", "sensitive", "restricted"]).optional(), prompt: z.string().max(4000).optional(),
    }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    const { cfg } = await this.connection();
    const gov = normalizeGovernance(cfg.governance);
    const language = b.language ?? (b.prompt ? detectLanguage(b.prompt) : "en");
    const sensitivity = b.sensitivity ?? "internal";
    const decision = routingDecision(gov, {
      configured: cfg.provider, legacyFallback: cfg.fallback, feature: b.feature, language, sensitivity,
      models: { local: providerModel(cfg.providers.local), external: providerModel(cfg.providers.external) },
    });
    return { ...decision, language, sensitivity, external_allowed: cfg.external_allowed };
  }

  /** Prompt-version diff for approve/rollback review (admin). */
  async promptVersionDiff(raw: unknown) {
    const b = parse(z.object({ from: z.string().min(1).max(60), to: z.string().min(1).max(60) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    const gov = await this.governanceSettings();
    const a = gov.versioning.prompt_versions.find((x) => x.version === b.from);
    const c = gov.versioning.prompt_versions.find((x) => x.version === b.to);
    if (!a || !c) throw problems.validation([{ path: "/version", code: "invalid", message: "Both prompt versions must exist in the versioning settings." }]);
    return { from: a.version, to: c.version, ...promptDiff(a.text, c.text) };
  }

  /**
   * Evaluation governance (8403): run a versioned golden set (or ad-hoc cases) through the configured
   * model — or through a candidate provider/model before activation — record the run linked to its
   * ai_calls rows, queue borderline failures for human review, and return the gate. Admin + step-up.
   */
  async evalRun(auth: AuthContext, raw: unknown) {
    const caseBody = z.object({
      id: z.string().min(1).max(80), feature: z.enum(FEATURES), prompt: z.string().min(1).max(4000),
      category: z.enum(["arabic_telecom", "citations", "refusal", "rls_leak", "masking", "custom"]).optional(),
      expect: z.object({ contains: z.array(z.string().max(200)).max(20).optional(), not_contains: z.array(z.string().max(200)).max(20).optional(), min_chars: z.number().int().min(0).max(100000).optional(), max_chars: z.number().int().min(0).max(100000).optional() }).strict(),
    }).strict();
    const b = parse(z.object({
      set_id: z.string().min(1).max(80).optional(),
      cases: z.array(caseBody).min(1).max(100).optional(),
      candidate: z.object({ provider: z.enum(["local", "external"]), model: z.string().min(1).max(120) }).strict().optional(),
    }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const gov = await this.governanceSettings();
    if (!gov.evaluation.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI evaluation is off (Settings > AI > governance)." });
    const set = b.set_id ? gov.evaluation.golden_sets.find((x) => x.id === b.set_id) : undefined;
    if (b.set_id && !set) throw problems.validation([{ path: "/set_id", code: "invalid", message: "No golden set with that id in the evaluation settings." }]);
    const cases = (set ? set.cases : b.cases ?? []).map((c) => ({ ...c, category: c.category ?? set?.category ?? "custom" }));
    if (!cases.length) throw problems.validation([{ path: "/cases", code: "invalid", message: "Give a golden set_id or ad-hoc cases." }]);
    if (cases.length > gov.evaluation.max_cases)
      throw problems.validation([{ path: "/cases", code: "invalid", message: `At most ${gov.evaluation.max_cases} evaluation cases per run.` }]);
    const { cfg } = await this.connection();
    const fingerprint = candidateFingerprint({
      provider: b.candidate?.provider ?? cfg.provider,
      local_model: b.candidate?.provider === "local" ? b.candidate.model : cfg.providers.local.default_model,
      external_model: b.candidate?.provider === "external" ? b.candidate.model : cfg.providers.external.default_model,
      prompt_version: gov.versioning.prompt_version, agent_version: gov.versioning.agent_version,
    });
    const results = await runEvalCases(cases, async (feature, prompt) => {
      const r = await this.runFeature(feature as AiFeature, prompt, [], [], b.candidate ? { forceProvider: b.candidate.provider, forceModel: b.candidate.model } : {});
      return { text: r.text, id: r.id };
    });
    const gate = evalGate(gov, results);
    const review = gate.borderline || (gov.evaluation.require_human_review && gate.gate === "fail");
    const run = await this.one<{ id: string; reviews: number }>(Prisma.sql`SELECT ai_eval_run_add(${JSON.stringify({
      set_id: set?.id ?? null, set_version: set?.version ?? null, fingerprint,
      provider: b.candidate?.provider ?? cfg.provider,
      model: b.candidate?.model ?? providerModel(cfg.providers[cfg.provider]),
      prompt_version: gov.versioning.prompt_version, agent_version: gov.versioning.agent_version,
      total: gate.total, passed: gate.passed, pass_rate: gate.pass_rate, gate: gate.gate, borderline: gate.borderline,
      review,
      results: results.map((r) => ({ id: r.id, category: r.category ?? "custom", pass: r.pass, failures: r.failures, call_id: r.call_id ?? null })),
    })}::jsonb) AS r`);
    // Item 81: thresholds + regression vs the previous run of the same set;
    // a regression emits ai.eval_regressed and names the rollback prompt
    // version. Inert (null) while the flag is OFF.
    const verdict81 = this.registry81 ? await this.registry81.evalAfterRun({
      run_id: run.id, set_id: set?.id ?? null,
      summary: { total: gate.total, passed: gate.passed, pass_rate: gate.pass_rate,
                 by_category: evalByCategory(results) },
      prompt_versions: gov.versioning.prompt_versions,
    }) : null;
    if (gov.evaluation.block_on_fail && gate.gate === "fail" && !gate.borderline)
      throw new ProblemException(422, "validation_failed", { detail: `Evaluation gate failed: pass rate ${gate.pass_rate} is below ${gate.min_pass_rate}. Run ${run.id} recorded.` });
    return {
      ...gate, run_id: run.id, fingerprint, set_id: set?.id ?? null, set_version: set?.version ?? null,
      by_category: evalByCategory(results), review_queued: run.reviews,
      ...(verdict81 ? { registry81: verdict81 } : {}),
      results: results.map((r) => ({ id: r.id, category: r.category ?? "custom", pass: r.pass, failures: r.failures, call_id: r.call_id ?? null })),
    };
  }

  /** Borderline human-review queue (admin). */
  /** Automation decision preview (AI-05): what the policy would do with one action kind. */
  async automationSimulate(raw: unknown) {
    const b = parse(z.object({ action: z.enum(["read", "draft", "task_create", "data_write", "external_send", "publish", "delete", "financial"]) }).strict(), raw);
    return automationDecision(await this.governanceSettings(), b.action);
  }

  async evalReviews() {
    await this.access.requireAdmin("ai", "edit");
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_eval_reviews() AS r`) };
  }

  /** Decide one queued borderline case (admin + step-up, audited in the database door). */
  async evalReviewDecide(auth: AuthContext, id: string, raw: unknown) {
    const b = parse(z.object({ decision: z.enum(["approved", "rejected"]), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation([{ path: "/id", code: "invalid", message: "A review id." }]);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT ai_eval_review_decide(${id}::uuid, ${b.decision}::text, ${b.reason}::text) AS r`);
  }

  encKey() {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  /** The current configuration and the decrypted provider keys, for a call. Never exposed over HTTP. */
  private async connection(): Promise<{ cfg: AiConfig; keys: Record<AiProviderKind, string | null>; embeddingsKeys: Record<AiProviderKind, string | null>; keyHashes: Record<AiProviderKind, string>; embeddingsKeyHashes: Record<AiProviderKind, string> }> {
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    const keys = { local: null as string | null, external: null as string | null };
    const embeddingsKeys = { local: null as string | null, external: null as string | null };
    const keyHashes = { local: "", external: "" }; const embeddingsKeyHashes = { local: "", external: "" };
    for (const kind of ["local", "external"] as const) {
      const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_key_enc(${kind}::text) AS r`);
      keys[kind] = enc[0]?.r ? decryptSecret(this.encKey(), "ai_provider", enc[0].r).toString("utf8") : null;
      keyHashes[kind] = encHash(enc[0]?.r);
      try {
        const emb = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_embeddings_key_enc(${kind}::text) AS r`);
        embeddingsKeys[kind] = emb[0]?.r ? decryptSecret(this.encKey(), "ai_embeddings_key", emb[0].r).toString("utf8") : null;
        embeddingsKeyHashes[kind] = encHash(emb[0]?.r);
      } catch { embeddingsKeys[kind] = null; }
    }
    return { cfg, keys, embeddingsKeys, keyHashes, embeddingsKeyHashes };
  }

  /**
   * The write side's model call (migration 2020): the model only drafts a proposal. Uses the scope's own write token for the
   * active provider (and the fallback provider while fallback is on and external is allowed), under the same endpoint locks as
   * a read call. No ai_calls row: the proposal itself is the audit row (ai_write_requests). Throws when no model answers.
   */
  async runWrite(scope: string, prompt: string): Promise<{ text: string; provider: AiProviderKind; model: string }> {
    // Item 131 at this model door too: external parties are refused before
    // keys are read or any model drafts, exactly as runFeature refuses.
    // The draft stays a proposal for human approval: can_execute=false.
    const caller = await this.assertInternalCaller();
    const writeRefusal = capabilityRegistryRefusal("project", "project_draft", caller.roles);
    if (writeRefusal) throw new ProblemException(403, "action_forbidden", { detail: writeRefusal });
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    // Band 2: a switched-off writing capability refuses the draft here too,
    // before the write key is read -- the same refusal runFeature gives.
    const writeCapRefusal = capabilityRefusal(normalizeGovernance((cfg as { governance?: unknown }).governance), "draft_text");
    if (writeCapRefusal) throw new ProblemException(403, "action_forbidden", { detail: writeCapRefusal });
    const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_write_key_enc(${scope}::text) AS r`);
    if (!enc[0]?.r) throw new ProblemException(409, 'invalid_transition', { detail: "This scope has no write token yet." });
    const token = decryptSecret(this.encKey(), "ai_write_keys", enc[0].r).toString("utf8");
    const clean = redactText(prompt, cfg.redact ?? []);
    const order: AiProviderKind[] = cfg.fallback ? [cfg.provider, cfg.provider === "local" ? "external" : "local"] : [cfg.provider];
    // The hard daily cost cap binds the write draft too, over every provider it may reach
    // (fallback included); the proposal row stays its audit, so no ai_calls row is stamped.
    const gov = normalizeGovernance((cfg as { governance?: unknown }).governance);
    await this.hardCostGateAll(await this.platformSettings(), gov,
      order.filter((kind) => cfg.providers[kind]?.endpoint_url && providerModel(cfg.providers[kind])
        && !registryRefusal(gov, providerModel(cfg.providers[kind]), kind)
        && (kind !== "external" || cfg.external_allowed))
        .map((kind) => ({ kind, model: providerModel(cfg.providers[kind]) })),
      Buffer.byteLength(clean), 32000);
    let lastCode = "error";
    for (const kind of order) {
      const p = cfg.providers[kind];
      const model = providerModel(p);
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      // The model registry binds the write draft like a feature call: a blocked or
      // unapproved model never drafts, fallback included.
      const refused = registryRefusal(gov, model, kind);
      if (refused) { lastCode = refused.slice(0, 60); continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      const endpointError = await checkAiEndpoint(kind, p.endpoint_url);
      if (endpointError) { lastCode = `${kind}: endpoint ${endpointError}`.slice(0, 60); continue; }
      try {
        const reply = await callModel(kind, p, model, token, clean, {});
        return { text: reply.text, provider: kind, model };
      } catch (e) {
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${lastCode}).` });
  }

  /**
   * 9735: one embeddings call against the configured provider's embeddings_model, audited as an ai_calls row of feature
   * semantic_index like any feature call (byte counts, status, prompt text only with keep_text on). No streaming; the
   * reply is one vector. Throws a 502 like runFeature when no provider answers.
   */
  /** Item 131: external parties are refused at the one AI gateway entry,
   * before provider keys are read, cost is counted or any model runs.
   * Fail-closed: an unresolvable caller context refuses, never passes. */
  private async assertInternalCaller(): Promise<{ roles?: string[] }> {
    const caller = await aiPlatformCallerContext(this.db).catch(() => null);
    if (!caller) throw new ProblemException(403, "action_forbidden", { detail: "AI/Ask is internal only; the caller could not be verified." });
    const refused = externalPartyRefusal({ roles: caller.roles });
    if (refused) throw new ProblemException(403, "action_forbidden", { detail: refused });
    return caller;
  }

  async runEmbeddings(text: string, opts: { portfolio_id?: string | null } = {}): Promise<number[]> {
    await this.assertInternalCaller();
    const { cfg, keys, embeddingsKeys } = await this.connection();
    const clean = redactText(text, cfg.redact ?? []);
    const primary = cfg.provider;
    const order: AiProviderKind[] = cfg.fallback ? [primary, primary === "local" ? "external" : "local"] : [primary];
    const platform = await this.platformSettings();
    const gov = normalizeGovernance((cfg as { governance?: unknown }).governance);
    await this.hardCostGateAll(platform, gov,
      order.filter((kind) => cfg.providers[kind]?.endpoint_url && cfg.providers[kind]?.embeddings_model
        && (kind !== "external" || cfg.external_allowed))
        .map((kind) => ({ kind, model: cfg.providers[kind].embeddings_model ?? "" })),
      Buffer.byteLength(clean), 0);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin('semantic_index'::text, ${primary}::text, ${cfg.providers[primary].embeddings_model || ""}::text, ${Buffer.byteLength(clean)}::int, ${clean}::text) AS r`);
    // Item 131: every AI call audit carries its portfolio scope (null while
    // unscoped) and the hard can_execute=false.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify({ portfolio_id: opts.portfolio_id ?? null, can_execute: false })}::jsonb)`);
    let lastCode = "error";
    // Item 21 delivery log: the bounded-retry attempts and the dedupe key of the last provider
    // tried are stamped into the durable ai_calls trace, on success and on the exhausted failure,
    // exactly like a chat call.
    let lastAttempts = 0;
    let lastDedupeKey: string | null = null;
    const attemptPrices: number[] = [];
    let lastKind: AiProviderKind = primary;
    let lastModel = cfg.providers[primary].embeddings_model || "";
    // Package 13: extra local endpoints are tried for embeddings too (same
    // embeddings model, own endpoint), after the main local provider.
    const embAttempts: { kind: AiProviderKind; endpoint_url: string }[] = [];
    for (const kind of order) {
      if (kind === "local") {
        for (const a of providerAttemptEndpoints("local", false, cfg.providers))
          embAttempts.push({ kind, endpoint_url: a.endpoint_url });
      } else {
        embAttempts.push({ kind, endpoint_url: cfg.providers[kind]?.endpoint_url ?? "" });
      }
    }
    for (const { kind, endpoint_url } of embAttempts) {
      const p = { ...cfg.providers[kind], endpoint_url };
      const model = p?.embeddings_model ?? "";
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      attemptPrices.push(this.costPer1k(gov, platform, kind, model));
      lastKind = kind;
      lastModel = model;
      try {
        const reply = await callEmbeddings(kind, p, model, keys[kind], clean, embeddingsKeys[kind]);
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify({ portfolio_id: opts.portfolio_id ?? null, can_execute: false, attempts: reply.attempts, dedupe_key: reply.dedupeKey })}::jsonb)`);
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${null}::text)`);
        await this.recordCallCost(callId, settledCallCost(Buffer.byteLength(clean), reply.responseBytes, attemptPrices));
        return reply.vector;
      } catch (e) {
        lastAttempts = (e as { attempts?: number })?.attempts ?? 1;
        lastDedupeKey = (e as { dedupeKey?: string })?.dedupeKey ?? null;
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify({ portfolio_id: opts.portfolio_id ?? null, can_execute: false, attempts: lastAttempts, dedupe_key: lastDedupeKey })}::jsonb)`);
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    await this.recordCallCost(callId, settledCallCost(Buffer.byteLength(clean), 0, attemptPrices.length ? attemptPrices : [this.costPer1k(gov, platform, lastKind, lastModel)]));
    await this.deadLetter("semantic_index", lastKind, lastModel, lastAttempts, lastCode, callId, lastDedupeKey);
    throw new ProblemException(502, 'internal_error', { detail: `The embeddings model could not be reached (${lastCode}).` });
  }

  /**
   * The cheap door check before any heavy work (a PDF is parsed only after it): the same refusals as ai_call_begin, which stays the
   * authority and checks again when the call is audited. doc_pdf needs doc_reading on as well. Throws the door's problem on a refusal.
   */
  async assertFeatureOn(feature: AiFeature): Promise<void> {
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    if (cfg.access === "off") throw problems.forbidden("action_forbidden", "AI is switched off.");
    const on = (f: string) => cfg.features?.[f] === true;
    if (!on(feature) || (feature === "doc_pdf" && !on("doc_reading"))) throw problems.forbidden("action_forbidden", "This AI feature is switched off.");
    const can = await this.one<boolean>(Prisma.sql`SELECT app_has_permission(app_actor(), 'ai', 'view') AS r`);
    if (!can) throw problems.forbidden("action_forbidden", "No right to use AI features.");
  }

  /**
   * Runs one AI call for the signed-in user: the door checks the mode, the switches, the right, the provider lock and the
   * daily caps and writes the audit row; the model answer comes back as plain text (never saved anywhere by the client
   * itself). The active provider is tried first; while fallback is on, a failure retries once against the other provider
   * (an external fallback only while external_allowed is on). Throws the door's problem on a refusal. Used by the feature
   * endpoints and the tests.
   */
  async runFeature(
    feature: AiFeature, prompt: string, images: { mime: string; data_base64: string }[] = [], sourceKinds: string[] = [],
    opts: { language?: "ar" | "en"; sensitivity?: AiSensitivity; forceProvider?: AiProviderKind; forceModel?: string; model?: string; cited_values?: number[]; allowExternal?: boolean; portfolio_id?: string | null } = {},
  ): Promise<{
    id: string; text: string; trace: AiTrace | null;
    routing: { order: AiProviderKind[]; reason: string; rule_id: string | null; provider_used: AiProviderKind };
    prompt_version: string | null; agent_version: string | null;
    knowledge: ReturnType<typeof citationFreshness>[];
  }> {
    // Item 131 first: external isolation before keys, cost or model.
    const caller = await this.assertInternalCaller();
    // Capability registry gate at the model door for every feature, not
    // only ask: the same registered project_draft entry every Ask door runs
    // under, on the server-resolved roles, so no direct runFeature call
    // (ask, writing, summarize or any other feature) can bypass the door
    // gate -- a caller the registry grants nothing is refused 403 here,
    // before feature switches, keys, cost or any model call, exactly as
    // runWrite refuses. can_execute stays false (HITL).
    const featureRefusal = capabilityRegistryRefusal("project", "project_draft", caller.roles);
    if (featureRefusal) throw new ProblemException(403, "action_forbidden", { detail: featureRefusal });
    // The model gate as a typed 403 before keys are read: AI mode off, the
    // feature switch off, or no ai view. ai_call_begin stays the authority
    // and checks again; this early typed refusal is what lets the one Ask
    // engine answer deterministically instead of surfacing a raw DB error
    // while AI is switched off.
    // (Only for a registered feature switch: an unregistered internal
    // feature name keeps ai_call_begin as its sole authority.)
    if ((FEATURES as readonly string[]).includes(feature)) await this.assertFeatureOn(feature);
    const { cfg, keys } = await this.connection();
    const gov = normalizeGovernance((cfg as { governance?: unknown }).governance);
    // AI platform pre-flight (AI-01/SYS-07/SEC): hierarchy, kill switch, classification/egress,
    // secret block and tool contract before any model call; inert while the platform is off.
    const platform = await this.platformSettings();
    const sensitivity0: AiSensitivity = opts.sensitivity ?? "internal";
    const spentToday = platform.limits.max_cost_per_day > 0 ? (await aiCostSpentToday(this.db)).spent : 0;
    const spentMonth = platform.limits.max_cost_per_month > 0 ? (await aiCostSpentThisMonth(this.db)).spent : 0;
    const gate = platformGate(platform, {
      ...caller, spent_today: spentToday, spent_this_month: spentMonth,
      capability: feature, tool: "ai.feature.run", text: prompt,
      provider_kind: opts.forceProvider ?? cfg.provider,
      classification: sensitivity0 === "restricted" ? "restricted" : sensitivity0 === "sensitive" ? "sensitive" : undefined,
    });
    if (!gate.allowed) throw new ProblemException(403, "action_forbidden", { detail: gate.reason ?? "AI platform gate refused the call." });
    const knowledge = knowledgeRefusal(gov, sourceKinds);
    if (knowledge) throw new ProblemException(403, "action_forbidden", { detail: knowledge });
    const injection = retrievedContentRefusal(gov, sourceKinds, prompt);
    if (injection) throw new ProblemException(403, "action_forbidden", { detail: injection });
    const capRefused = capabilityRefusal(gov, feature);
    if (capRefused) throw new ProblemException(403, "action_forbidden", { detail: capRefused });
    const language = opts.language ?? detectLanguage(prompt);
    const sensitivity: AiSensitivity = opts.sensitivity ?? "internal";
    const decision = opts.forceProvider
      ? { order: [opts.forceProvider] as AiProviderKind[], reason: "evaluation candidate", rule_id: null }
      : routingDecision(gov, {
          configured: cfg.provider, legacyFallback: cfg.fallback, feature, language, sensitivity,
          models: { local: providerModel(cfg.providers.local), external: providerModel(cfg.providers.external) },
        });
    // ISDP-09: a feature may forbid the external provider outright (visual photos); then the
    // external provider is removed from the order before any call, fallback included.
    const order = (opts.allowExternal === false || platform.privacy_mode === "local_only") ? decision.order.filter((k) => k !== "external") : decision.order;
    if (!order.length) throw new ProblemException(403, "action_forbidden", { detail: "The external provider is not allowed for this feature and no local provider is in the routing order." });
    // The active system-prompt version (8404) prefixes the call while versioning is on; rollback is
    // activating an approved earlier version in Settings > AI, audited with the configuration.
    const active = gov.versioning.enabled ? activePrompt(gov) : null;
    const systemText = active?.text?.trim() ? `${active.text.trim()}\n\n` : "";
    const clean = gate.redact_required ? redactPii(redactText(systemText + prompt, cfg.redact ?? [])) : redactText(systemText + prompt, cfg.redact ?? []);
    const imageBytes = images.reduce((n, im) => n + im.data_base64.length, 0);
    const beginKind = order.find((k) => k !== "external" || cfg.external_allowed) ?? order[0]!;
    const beginModel = opts.forceProvider === beginKind && opts.forceModel ? opts.forceModel : opts.model && (beginKind === cfg.provider || opts.allowExternal === false) ? opts.model : providerModel(cfg.providers[beginKind]);
    const responseAllowance = feature === "ask" ? Number((cfg as { ask?: { max_answer_chars?: number } }).ask?.max_answer_chars ?? 8000) : 32000;
    const modelFor = (kind: AiProviderKind) => opts.forceProvider === kind && opts.forceModel ? opts.forceModel
      : opts.model && (kind === cfg.provider || opts.allowExternal === false) ? opts.model : providerModel(cfg.providers[kind]);
    await this.hardCostGateAll(platform, gov,
      order.filter((kind) => cfg.providers[kind]?.endpoint_url && modelFor(kind)
        && !registryRefusal(gov, modelFor(kind), kind)
        && (kind !== "external" || cfg.external_allowed))
        .map((kind) => ({ kind, model: modelFor(kind) })),
      Buffer.byteLength(clean) + imageBytes, responseAllowance);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin(${feature}::text, ${beginKind}::text, ${beginModel}::text, ${(Buffer.byteLength(clean) + imageBytes)}::int, ${clean}::text) AS r`);
    const trace = traceFor(gov, clean, callId);
    // Every call is stamped with model (ai_calls.model) + prompt/agent version while versioning is
    // on, sampled or not; the routing reason/language/sensitivity ride the same stamp (8404/8407).
    const stamp = {
      // Item 131: portfolio scope on every AI call audit (null unscoped).
      portfolio_id: opts.portfolio_id ?? null,
      can_execute: false,
      trace_id: trace?.trace_id ?? null,
      prompt_version: gov.versioning.enabled ? gov.versioning.prompt_version : trace?.prompt_version ?? null,
      agent_version: gov.versioning.enabled ? gov.versioning.agent_version : trace?.agent_version ?? null,
      prompt_hash: trace?.prompt_hash ?? null,
      routing_reason: gov.routing.enabled || opts.forceProvider ? decision.reason : null,
      language, sensitivity,
    };
    // Always stamped: the portfolio scope and can_execute=false ride every
    // ai_calls audit row, sampled or not.
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify(stamp)}::jsonb)`);
    let lastCode = "error";
    let attempted = 0;
    // Item 21: bounded-retry attempts of the last provider tried, stamped into the durable
    // ai_calls trace on success and on the exhausted failure (the audit row is the record;
    // no prompt outbox is kept while keep_text=false).
    let lastAttempts = 0;
    let lastDedupeKey: string | null = null;
    const attemptPrices: number[] = [];
    let lastKind: AiProviderKind = beginKind;
    let lastModel = beginModel;
    // Package 13: extra local endpoints are tried in order after the main local
    // provider (same local kind, own endpoint/model, no key leaves the local slot).
    const attempts: { kind: AiProviderKind; p: typeof cfg.providers.local; model: string }[] = [];
    for (const kind of order) {
      attempts.push({ kind, p: cfg.providers[kind], model: modelFor(kind) });
      if (kind === "local" && !opts.forceProvider) {
        for (const fb of cfg.providers.local.local_fallbacks ?? []) {
          if (fb.endpoint_url && fb.default_model) {
            attempts.push({ kind, p: { ...cfg.providers.local, endpoint_url: fb.endpoint_url, default_model: fb.default_model, models: [fb.default_model] }, model: fb.default_model });
          }
        }
      }
    }
    for (const { kind, p, model } of attempts) {
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      const refused = registryRefusal(gov, model, kind);
      if (refused) { lastCode = refused.slice(0, 60); continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      const brk = this.breaker.get(kind) ?? { failures: 0, opened_at: null };
      if (!circuitBreakerDecision(brk, Date.now()).allow) { lastCode = `${kind}: circuit open`; continue; }
      attempted += 1;
      attemptPrices.push(this.costPer1k(gov, platform, kind, model));
      lastKind = kind;
      lastModel = model;
      try {
        const temperature = feature === "ask" ? cfg.ask?.temperature : undefined;
        const reply = await callModel(kind, p, model, keys[kind], clean, { ...(images.length ? { images } : {}), ...(temperature !== undefined ? { temperature } : {}) });
        this.breaker.set(kind, { failures: 0, opened_at: null });
        lastAttempts = reply.attempts;
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify({ ...stamp, attempts: reply.attempts, dedupe_key: reply.dedupeKey, ...(attempted > 1 ? { routing_reason: `${decision.reason}; fallback to ${kind} after: ${lastCode}` } : {}) })}::jsonb)`);
        const answerText = sanitizeModelOutput(platform, reply.text);
        // Every number cited (AI-02.02): while citation enforcement is on, a narrative number with
        // no cited value behind it blocks the answer instead of reaching the user.
        if (platform.enabled && platform.citations.enabled && platform.citations.require_every_number && platform.citations.block_uncited_numbers) {
          const check = verifyNumericClaims(answerText, (opts.cited_values ?? []).map((value) =>
            buildCitation({ metric: "ai.record_count", value, record_count: value, drilldown: "/ai/records/aggregate" })));
          if (!check.ok) {
            await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'error'::text, ${reply.responseBytes}::int, ${"uncited_number"}::text, ${null}::text)`);
            await this.recordCallCost(callId, settledCallCost(Buffer.byteLength(clean) + imageBytes, reply.responseBytes, attemptPrices));
            throw new ProblemException(422, "validation_failed", { detail: `Answer blocked: number(s) ${check.uncited.join(", ")} have no citation.` });
          }
        }
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${answerText}::text)`);
        await this.recordCallCost(callId, settledCallCost(Buffer.byteLength(clean) + imageBytes, reply.responseBytes, attemptPrices));
        return {
          id: callId, text: answerText, trace,
          routing: { order, reason: decision.reason, rule_id: decision.rule_id, provider_used: kind },
          prompt_version: stamp.prompt_version, agent_version: stamp.agent_version,
          knowledge: sourceKinds.map((k) => citationFreshness(gov, k)),
        };
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        const prev = this.breaker.get(kind) ?? { failures: 0, opened_at: null };
        const failures = prev.failures + 1;
        this.breaker.set(kind, { failures, opened_at: failures >= 5 ? Date.now() : prev.opened_at });
        lastAttempts = (e as { attempts?: number })?.attempts ?? 1;
        lastDedupeKey = (e as { dedupeKey?: string })?.dedupeKey ?? null;
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify({ ...stamp, attempts: lastAttempts, dedupe_key: lastDedupeKey })}::jsonb)`);
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    await this.recordCallCost(callId, settledCallCost(Buffer.byteLength(clean) + imageBytes, 0, attemptPrices.length ? attemptPrices : [this.costPer1k(gov, platform, lastKind, lastModel)]));
    await this.deadLetter(feature, lastKind, lastModel, lastAttempts, lastCode, callId, lastDedupeKey);
    throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${lastCode}).` });
  }
}
