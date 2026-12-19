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
import { callModel, checkAiEndpoint, providerModel, redactText, type AiConfig, type AiProviderKind } from "./ai.client";

const FEATURES = ["draft_text", "summarize", "nl_search", "data_quality", "doc_reading"] as const;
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
}).strict();
const putBody = configBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict();
const clearBody = z.object({ provider: z.enum(["local", "external"]), reason: z.string().trim().min(3).max(1000) }).strict();
const testBody = z.object({ provider: z.enum(["local", "external"]) }).strict();
const keyBody = z.object({ provider: z.enum(["local", "external"]), key: z.string().min(8).max(500), reason: z.string().trim().min(3).max(1000) }).strict();

/** The outcome of one test message. `error` is a short code (never the provider's text); the key is never in it. */
export interface AiTestResult { ok: boolean; provider: AiProviderKind; model: string; ms: number; error?: string }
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
    return this.one(Prisma.sql`SELECT admin_set_ai_config(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async setKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const key = this.encKey();
    return this.one(Prisma.sql`SELECT admin_set_ai_key(${b.provider}::text, ${encryptSecret(key, "ai_provider", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
  }

  async clearKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(clearBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_clear_ai_key(${b.provider}::text, ${b.reason}::text) AS r`);
  }

  /**
   * One fixed test message to one provider as it is saved (endpoint, model, saved key), so an admin can verify it before switching
   * AI on. No company data is in the message, no ai_calls row is written and the mode may be off. The same endpoint rules and the
   * external lock apply as for a real call. The outcome is audited through admin_ai_test_audit; the answer carries a short code only.
   */
  async testConnection(raw: unknown): Promise<AiTestResult> {
    const { provider } = parse(testBody, raw);
    await this.access.requireAdmin("ai", "edit");
    const { cfg, keys } = await this.connection();
    const p = cfg.providers[provider];
    const model = providerModel(p);
    const t0 = Date.now();
    let error: string | undefined;
    if (!p.endpoint_url) error = "not configured";
    else if (!model) error = "no model";
    else if (provider === "external" && !cfg.external_allowed) error = "external provider is locked";
    else {
      try {
        await callModel(provider, p, model, keys[provider], "Reply with the single word OK.");
      } catch (e) {
        error = e instanceof Error ? e.message.slice(0, 100) : "failed";
      }
    }
    const ms = Date.now() - t0;
    await this.one(Prisma.sql`SELECT admin_ai_test_audit(${provider}::text, ${error === undefined}::boolean, ${error ?? ""}::text, ${ms}::integer) AS r`);
    return { ok: error === undefined, provider, model, ms, ...(error === undefined ? {} : { error }) };
  }

  async callsOfDay(day: string | undefined): Promise<{ items: unknown[] }> {
    await this.access.requireAdmin("ai", "edit");
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw problems.validation([{ path: "/day", code: "invalid", message: "A date." }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_calls_of_day(${day ?? null}::date) AS r`) };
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
  async runFeature(feature: AiFeature, prompt: string, images: { mime: string; data_base64: string }[] = []): Promise<{ id: string; text: string }> {
    const { cfg, keys } = await this.connection();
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
        return { id: callId, text: reply.text };
      } catch (e) {
        lastCode = e instanceof Error ? e.message.slice(0, 60) : "error";
      }
    }
    await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, ${null}::text, ${null}::text, 'error'::text, ${0}::int, ${lastCode}::text, ${null}::text)`);
    throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${lastCode}).` });
  }
}
