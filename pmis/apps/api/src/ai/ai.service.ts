import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { ProblemException } from "../common/problem";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { aiProviderStyle, callModel, checkAiEndpoint, providerModel, redactText, type AiConfig, type AiProviderKind } from "./ai.client";
import { runEvalCases } from "./ai-eval";
import {
  AI_GOVERNANCE_DEFAULTS, evalGate, feedbackSummary, knowledgeRefusal, normalizeGovernance,
  registryRefusal, routingOrder, traceFor, usageAnalytics, type AiGovernance, type AiTrace,
} from "./ai-governance";

const FEATURES = ["draft_text", "summarize", "nl_search", "data_quality", "doc_reading", "ask"] as const;

/** The AI Ask settings defaults (9937): today's behaviour until an admin changes them in Settings > AI. */
export const AI_ASK_DEFAULTS = {
  // AI-side model tuning only. The Ask caps, citation requirement and answer language are the Ask
  // module's single settings set (ask.features, 3210/3240); they are not duplicated here.
  max_records: 0, max_answer_chars: 8000,
  allow_unanchored: true, scope_kinds: [] as string[],
  temperature: 0.2, system_prompt_extra: "",
};
export { AI_GOVERNANCE_DEFAULTS, type AiGovernance };
export type AiAskSettings = typeof AI_ASK_DEFAULTS;
export type AiFeature = (typeof FEATURES)[number];

const providerBody = z.object({
  endpoint_url: z.string().max(200).regex(/^(|https?:\/\/\S+)$/),
  models: z.array(z.string().min(1).max(120)).max(20),
  default_model: z.string().max(120),
  timeout_ms: z.number().int().min(3000).max(120000),
}).strict();
const configBody = z.object({
  access: z.enum(["off", "read", "read_write"]),
  provider: z.enum(["local", "external"]),
  providers: z.object({ local: providerBody, external: providerBody }).strict(),
  external_allowed: z.boolean(),
  fallback: z.boolean(),
  features: z.record(z.enum(FEATURES), z.boolean()),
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
    evaluation: z.object({ enabled: z.boolean(), min_pass_rate: z.number().min(0).max(1), max_cases: z.number().int().min(1).max(100), block_on_fail: z.boolean() }).strict(),
    registry: z.object({ enabled: z.boolean(), require_approved: z.boolean(), approved_models: z.array(z.string().min(1).max(120)).max(50), blocked_models: z.array(z.string().min(1).max(120)).max(50) }).strict(),
    versioning: z.object({ enabled: z.boolean(), prompt_version: z.string().min(1).max(60), agent_version: z.string().min(1).max(60) }).strict(),
    analytics: z.object({ enabled: z.boolean(), group_by: z.enum(["feature", "provider", "model", "status"]) }).strict(),
    feedback: z.object({ enabled: z.boolean(), require_reason_for_negative: z.boolean(), min_rating_count: z.number().int().min(1).max(10000) }).strict(),
    observability: z.object({ enabled: z.boolean(), sample_rate: z.number().min(0).max(1), include_prompt_hash: z.boolean() }).strict(),
    knowledge: z.object({ enabled: z.boolean(), allowed_source_kinds: z.array(z.string().min(1).max(60)).max(20), blocked_source_kinds: z.array(z.string().min(1).max(60)).max(20), require_sources: z.boolean() }).strict(),
    routing: z.object({ enabled: z.boolean(), strategy: z.enum(["configured", "local_first", "external_first"]), fallback_chain: z.array(z.enum(["local", "external"])).max(2), max_attempts: z.number().int().min(1).max(2) }).strict(),
  }).strict().optional(),
}).strict();
const putBody = configBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict();
const keyBody = z.object({ provider: z.enum(["local", "external"]), key: z.string().min(8).max(500), reason: z.string().trim().min(3).max(1000) }).strict();

export interface AiState extends Record<string, unknown> {
  enabled: boolean; access: "off" | "read" | "read_write"; features: Record<string, boolean>; can_edit: boolean;
  version?: number; has_key?: { local: boolean; external: boolean };
}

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
  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  /** The AI Ask settings in force, read on every call so a change takes effect without a deploy. */
  async askSettings(): Promise<AiAskSettings> {
    const cfg = await this.one<{ ask?: Partial<AiAskSettings> }>(Prisma.sql`SELECT ai_cfg() AS r`);
    return { ...AI_ASK_DEFAULTS, ...(cfg.ask ?? {}) };
  }

  state(): Promise<AiState> {
    return this.one(Prisma.sql`SELECT ai_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<AiState> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin("ai", "edit");
    for (const kind of ["local", "external"] as const) {
      const p = body.providers[kind];
      if (p.default_model && !p.models.includes(p.default_model)) throw problems.validation([{ path: `/providers/${kind}/default_model`, code: "invalid", message: "The default model is one of the model list." }]);
      const endpointError = p.endpoint_url ? await checkAiEndpoint(kind, p.endpoint_url) : null;
      if (endpointError) throw problems.validation([{ path: `/providers/${kind}/endpoint_url`, code: "invalid", message: `This endpoint is not allowed for the ${kind} provider (${endpointError}).` }]);
    }
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const full = { ...body, ask: body.ask ?? { ...AI_ASK_DEFAULTS }, governance: normalizeGovernance(body.governance) };
    return this.one(Prisma.sql`SELECT admin_set_ai_config(${JSON.stringify(full)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async setKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const key = this.encKey();
    return this.one(Prisma.sql`SELECT admin_set_ai_key(${b.provider}::text, ${encryptSecret(key, "ai_provider", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
  }

  /** Connection test for one saved provider (admin + step-up): a fixed ping with no workspace data, so it may run
   * before the mode is switched on. The external lock still applies: nothing leaves the network while it is off. */
  async testConnection(auth: AuthContext, raw: unknown): Promise<{ ok: true; provider: AiProviderKind; style: string; model: string; ms: number }> {
    const b = parse(z.object({ provider: z.enum(["local", "external"]) }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const { cfg, keys } = await this.connection();
    const p = cfg.providers[b.provider];
    const model = providerModel(p);
    if (!p?.endpoint_url || !model) throw problems.validation([{ path: `/providers/${b.provider}`, code: "invalid", message: "Save an endpoint and a default model first." }]);
    if (b.provider === "external" && !cfg.external_allowed) throw problems.validation([{ path: "/external_allowed", code: "invalid", message: "The external provider is locked (external_allowed is off)." }]);
    const started = Date.now();
    await callModel(b.provider, p, model, keys[b.provider], "Reply with the single word: OK");
    return { ok: true, provider: b.provider, style: aiProviderStyle(p.endpoint_url), model, ms: Date.now() - started };
  }

  async callsOfDay(day: string | undefined): Promise<{ items: unknown[] }> {
    await this.access.requireAdmin("ai", "edit");
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw problems.validation([{ path: "/day", code: "invalid", message: "A date." }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_calls_of_day(${day ?? null}::date) AS r`) };
  }

  /** The governance settings in force (9937), read on every call; all off by default. */
  async governanceSettings(): Promise<AiGovernance> {
    const cfg = await this.one<{ governance?: unknown }>(Prisma.sql`SELECT ai_cfg() AS r`);
    return normalizeGovernance(cfg.governance);
  }

  /** Usage analytics over the existing ai_calls audit of one day (admin; gated by governance.analytics). */
  async analytics(day: string | undefined) {
    const gov = await this.governanceSettings();
    if (!gov.analytics.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI usage analytics is off (Settings > AI > governance)." });
    const { items } = await this.callsOfDay(day);
    return usageAnalytics(gov, items as { feature?: string; provider?: string; model?: string; status?: string; request_bytes?: number; response_bytes?: number }[]);
  }

  /** Feedback loop: rate one of the caller's own AI calls (gated by governance.feedback). */
  async feedback(raw: unknown) {
    const b = parse(z.object({ call_id: z.string().uuid(), rating: z.enum(["up", "down"]), reason: z.string().trim().max(1000).optional() }).strict(), raw);
    const gov = await this.governanceSettings();
    if (!gov.feedback.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI feedback is off (Settings > AI > governance)." });
    if (b.rating === "down" && gov.feedback.require_reason_for_negative && !(b.reason && b.reason.length >= 3))
      throw problems.validation([{ path: "/reason", code: "invalid", message: "A reason is required for a negative rating." }]);
    await this.one(Prisma.sql`SELECT ai_feedback_add(${b.call_id}::uuid, ${b.rating}::text, ${b.reason ?? null}::text) AS r`);
    const rows = await this.one<{ rating: string }[]>(Prisma.sql`SELECT ai_feedback_summary() AS r`);
    return { ok: true, summary: feedbackSummary(gov, rows) };
  }

  /** Evaluation governance: run golden cases through the configured model (admin + step-up, gated). */
  async evalRun(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({
      cases: z.array(z.object({
        id: z.string().min(1).max(80), feature: z.enum(FEATURES), prompt: z.string().min(1).max(4000),
        expect: z.object({ contains: z.array(z.string().max(200)).max(20).optional(), not_contains: z.array(z.string().max(200)).max(20).optional(), min_chars: z.number().int().min(0).max(100000).optional(), max_chars: z.number().int().min(0).max(100000).optional() }).strict(),
      }).strict()).min(1).max(100),
    }).strict(), raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const gov = await this.governanceSettings();
    if (!gov.evaluation.enabled) throw new ProblemException(403, "action_forbidden", { detail: "AI evaluation is off (Settings > AI > governance)." });
    if (b.cases.length > gov.evaluation.max_cases)
      throw problems.validation([{ path: "/cases", code: "invalid", message: `At most ${gov.evaluation.max_cases} evaluation cases per run.` }]);
    const results = await runEvalCases(b.cases, async (feature, prompt) => (await this.runFeature(feature as AiFeature, prompt)).text);
    const gate = evalGate(gov, results);
    if (gov.evaluation.block_on_fail && gate.gate === "fail")
      throw new ProblemException(422, "validation_failed", { detail: `Evaluation gate failed: pass rate ${gate.pass_rate} is below ${gate.min_pass_rate}.` });
    return { ...gate, results: results.map((r) => ({ id: r.id, pass: r.pass, failures: r.failures })) };
  }

  private encKey() {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  /** The current configuration and the decrypted provider keys, for a call. Never exposed over HTTP. */
  private async connection(): Promise<{ cfg: AiConfig; keys: Record<AiProviderKind, string | null> }> {
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    const keys = { local: null as string | null, external: null as string | null };
    for (const kind of ["local", "external"] as const) {
      const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_key_enc(${kind}::text) AS r`);
      keys[kind] = enc[0]?.r ? decryptSecret(this.encKey(), "ai_provider", enc[0].r).toString("utf8") : null;
    }
    return { cfg, keys };
  }

  /**
   * Runs one AI call for the signed-in user: the door checks the mode, the switches, the right, the provider lock and the
   * daily caps and writes the audit row; the model answer comes back as plain text (never saved anywhere by the client
   * itself). The active provider is tried first; while fallback is on, a failure retries once against the other provider
   * (an external fallback only while external_allowed is on). Throws the door's problem on a refusal. Used by the feature
   * endpoints and the tests.
   */
  async runFeature(feature: AiFeature, prompt: string, images: { mime: string; data_base64: string }[] = [], sourceKinds: string[] = []): Promise<{ id: string; text: string; trace: AiTrace | null }> {
    const { cfg, keys } = await this.connection();
    const gov = normalizeGovernance((cfg as { governance?: unknown }).governance);
    const knowledge = knowledgeRefusal(gov, sourceKinds);
    if (knowledge) throw new ProblemException(403, "action_forbidden", { detail: knowledge });
    const clean = redactText(prompt, cfg.redact ?? []);
    const primary = cfg.provider;
    const order: AiProviderKind[] = routingOrder(gov, primary, cfg.fallback);
    const imageBytes = images.reduce((n, im) => n + im.data_base64.length, 0);
    const beginKind = order.find((k) => k !== "external" || cfg.external_allowed) ?? order[0]!;
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin(${feature}::text, ${beginKind}::text, ${providerModel(cfg.providers[beginKind])}::text, ${(Buffer.byteLength(clean) + imageBytes)}::int, ${clean}::text) AS r`);
    const trace = traceFor(gov, clean, callId);
    if (trace) await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_trace(${callId}::uuid, ${JSON.stringify(trace)}::jsonb)`);
    let lastCode = "error";
    for (const kind of order) {
      const p = cfg.providers[kind];
      const model = providerModel(p);
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      const refused = registryRefusal(gov, model);
      if (refused) { lastCode = refused.slice(0, 60); continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      try {
        const temperature = feature === "ask" ? cfg.ask?.temperature : undefined;
        const reply = await callModel(kind, p, model, keys[kind], clean, { ...(images.length ? { images } : {}), ...(temperature !== undefined ? { temperature } : {}) });
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${reply.text}::text)`);
        return { id: callId, text: reply.text, trace };
      } catch (e) {
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${lastCode}).` });
  }
}
