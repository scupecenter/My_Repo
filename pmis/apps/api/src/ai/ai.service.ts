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
import { callEmbeddings, callModel, checkAiEndpoint, providerModel, redactText, type AiConfig, type AiProviderKind } from "./ai.client";
import { normalizePlatform, platformGate, type AiPlatformSettings } from "./ai-platform";
import { aiCostMeter, aiPlatformCallerContext, estimateCallCost } from "./ai-platform-context";

const FEATURES = ["draft_text", "summarize", "nl_search", "data_quality", "doc_reading", "ask", "ask_memory", "semantic_index", "report_summary", "report_anomaly", "report_variance", "report_nl_query"] as const;
export type AiFeature = (typeof FEATURES)[number];

const providerBody = z.object({
  endpoint_url: z.string().max(200).regex(/^(|https?:\/\/\S+)$/),
  models: z.array(z.string().min(1).max(120)).max(20),
  default_model: z.string().max(120),
  timeout_ms: z.number().int().min(3000).max(120000),
  embeddings_model: z.string().max(120).optional(), // absent = preserve the stored model (union no-wipe save, owner #3799)
}).strict();
const configBody = z.object({
  access: z.enum(["off", "read", "read_write"]),
  provider: z.enum(["local", "external"]),
  providers: z.object({ local: providerBody, external: providerBody }).strict(),
  external_allowed: z.boolean(),
  fallback: z.boolean(),
  features: z.partialRecord(z.enum(FEATURES), z.boolean()), // partial: an omitted switch keeps its stored value
  per_user_daily: z.number().int().min(1).max(1000),
  global_daily: z.number().int().min(1).max(100000),
  keep_text: z.boolean(),
  redact: z.array(z.string().min(1).max(100)).max(50),
  retention_days: z.number().int().min(7).max(3650),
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
  // Union no-wipe guard (owner #3799): the ask/governance sections are carried through untouched so a
  // save from this carrier never drops them; the union door (9735) validates their shape.
  ask: z.record(z.string(), z.unknown()).optional(),
  governance: z.record(z.string(), z.unknown()).optional(),
}).strict();
// The state document carries read-only fields (usage, enabled, has_key, version, can_edit, updated_*); a client may
// round-trip the whole state back, so they are accepted here and stripped before the config door - never stored.
const putBody = configBody.extend({
  reason: z.string().trim().min(3).max(1000),
  usage: z.unknown().optional(), enabled: z.unknown().optional(), has_key: z.unknown().optional(),
  version: z.unknown().optional(), can_edit: z.unknown().optional(),
  updated_at: z.unknown().optional(), updated_by: z.unknown().optional(),
  semantic: z.unknown().optional(), write: z.unknown().optional(),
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

  state(): Promise<AiState> {
    return this.one(Prisma.sql`SELECT ai_state() AS r`);
  }

  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<AiState> {
    const parsed = parse(putBody, raw);
    const { reason, ...rest } = parsed;
    const body = { ...rest, usage: undefined, enabled: undefined, has_key: undefined, version: undefined, can_edit: undefined, updated_at: undefined, updated_by: undefined, semantic: undefined, write: undefined };
    for (const k of ['usage', 'enabled', 'has_key', 'version', 'can_edit', 'updated_at', 'updated_by', 'semantic', 'write'] as const) delete body[k];
    await this.access.requireAdmin("ai", "edit");
    for (const kind of ["local", "external"] as const) {
      const p = body.providers[kind];
      if (p.default_model && !p.models.includes(p.default_model)) throw problems.validation([{ path: `/providers/${kind}/default_model`, code: "invalid", message: "The default model is one of the model list." }]);
      const endpointError = p.endpoint_url ? await checkAiEndpoint(kind, p.endpoint_url) : null;
      if (endpointError) throw problems.validation([{ path: `/providers/${kind}/endpoint_url`, code: "invalid", message: `This endpoint is not allowed for the ${kind} provider (${endpointError}).` }]);
    }
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const cur = await this.one<{ providers?: Record<string, { embeddings_model?: string }>; features?: Record<string, boolean>; ask?: unknown; governance?: unknown; memory?: unknown }>(Prisma.sql`SELECT ai_cfg() AS r`);
    const full = {
      ...body,
      providers: {
        local: { ...body.providers.local, embeddings_model: body.providers.local.embeddings_model ?? cur.providers?.local?.embeddings_model ?? "" },
        external: { ...body.providers.external, embeddings_model: body.providers.external.embeddings_model ?? cur.providers?.external?.embeddings_model ?? "" },
      },
      features: Object.fromEntries(FEATURES.map((f) => [f, body.features[f] ?? cur.features?.[f] ?? false])),
      ask: body.ask ?? cur.ask, governance: body.governance ?? cur.governance, memory: body.memory ?? cur.memory,
    };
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

  async setKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const key = this.encKey();
    return this.one(Prisma.sql`SELECT admin_set_ai_key(${b.provider}::text, ${encryptSecret(key, "ai_provider", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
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
      return normalizePlatform(undefined);
    }
  }

  encKey() {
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
   * The write side's model call (migration 2020): the model only drafts a proposal. Uses the scope's own write token for the
   * active provider (and the fallback provider while fallback is on and external is allowed), under the same endpoint locks as
   * a read call. No ai_calls row: the proposal itself is the audit row (ai_write_requests). Throws when no model answers.
   */
  async runWrite(scope: string, prompt: string): Promise<{ text: string; provider: AiProviderKind; model: string }> {
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_write_key_enc(${scope}::text) AS r`);
    if (!enc[0]?.r) throw new ProblemException(409, 'invalid_transition', { detail: "This scope has no write token yet." });
    const token = decryptSecret(this.encKey(), "ai_write_keys", enc[0].r).toString("utf8");
    const clean = redactText(prompt, cfg.redact ?? []);
    const order: AiProviderKind[] = cfg.fallback ? [cfg.provider, cfg.provider === "local" ? "external" : "local"] : [cfg.provider];
    let lastCode = "error";
    for (const kind of order) {
      const p = cfg.providers[kind];
      const model = providerModel(p);
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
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
   * Runs one AI call for the signed-in user: the door checks the mode, the switches, the right, the provider lock and the
   * daily caps and writes the audit row; the model answer comes back as plain text (never saved anywhere by the client
   * itself). The active provider is tried first; while fallback is on, a failure retries once against the other provider
   * (an external fallback only while external_allowed is on). Throws the door's problem on a refusal. Used by the feature
   * endpoints and the tests.
   */
  /**
   * 9735: one embeddings call against the configured provider's embeddings_model, audited as an ai_calls row of feature
   * semantic_index like any feature call (byte counts, status, prompt text only with keep_text on). No streaming; the
   * reply is one vector. Throws a 502 like runFeature when no provider answers.
   */
  async runEmbeddings(text: string): Promise<number[]> {
    const { cfg, keys } = await this.connection();
    const clean = redactText(text, cfg.redact ?? []);
    const primary = cfg.provider;
    const order: AiProviderKind[] = cfg.fallback ? [primary, primary === "local" ? "external" : "local"] : [primary];
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin('semantic_index'::text, ${primary}::text, ${cfg.providers[primary].embeddings_model || ""}::text, ${Buffer.byteLength(clean)}::int, ${clean}::text) AS r`);
    let lastCode = "error";
    for (const kind of order) {
      const p = cfg.providers[kind];
      const model = p?.embeddings_model ?? "";
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      try {
        const reply = await callEmbeddings(kind, p, model, keys[kind], clean);
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${null}::text)`);
        return reply.vector;
      } catch (e) {
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    throw new ProblemException(502, 'internal_error', { detail: `The embeddings model could not be reached (${lastCode}).` });
  }

  async runFeature(feature: AiFeature, prompt: string, images: { mime: string; data_base64: string }[] = []): Promise<{ id: string; text: string }> {
    const { cfg, keys } = await this.connection();
    // AI platform pre-flight with the real caller context (tenant/project/role/user)
    // and the live cost soft stop; inert while the platform is off.
    const platform = await this.platformSettings();
    const caller = platform.enabled ? await aiPlatformCallerContext(this.db) : {};
    const gate = platformGate(platform, {
      ...caller, spent_today: aiCostMeter.spentToday(),
      capability: feature, tool: "ai.feature.run", text: prompt, provider_kind: cfg.provider,
    });
    if (!gate.allowed) throw new ProblemException(403, "action_forbidden", { detail: gate.reason ?? "AI platform gate refused the call." });
    const clean = redactText(prompt, cfg.redact ?? []);
    const primary = cfg.provider;
    const order: AiProviderKind[] = cfg.fallback ? [primary, primary === "local" ? "external" : "local"] : [primary];
    const imageBytes = images.reduce((n, im) => n + im.data_base64.length, 0);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin(${feature}::text, ${primary}::text, ${providerModel(cfg.providers[primary])}::text, ${(Buffer.byteLength(clean) + imageBytes)}::int, ${clean}::text) AS r`);
    let lastCode = "error";
    for (const kind of order) {
      const p = cfg.providers[kind];
      const model = providerModel(p);
      if (!p?.endpoint_url || !model) { lastCode = `${kind}: not configured`; continue; }
      if (kind === "external" && !cfg.external_allowed) { lastCode = "external locked"; continue; }
      try {
        const reply = await callModel(kind, p, model, keys[kind], clean, images.length ? { images } : {});
        await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${kind}::text, ${model}::text, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${reply.text}::text)`);
        aiCostMeter.record(estimateCallCost(Buffer.byteLength(clean) + imageBytes, reply.responseBytes, platform.limits.estimated_cost_per_1k_tokens));
        return { id: callId, text: reply.text };
      } catch (e) {
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${lastCode}).` });
  }
}
