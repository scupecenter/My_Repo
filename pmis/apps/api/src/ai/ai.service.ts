import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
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
import { callModel, checkAiEndpoint, redactText, type AiConfig } from "./ai.client";

const FEATURES = ["draft_text", "summarize", "nl_search", "data_quality", "doc_reading"] as const;
export type AiFeature = (typeof FEATURES)[number];

const configBody = z.object({
  enabled: z.boolean(),
  mode: z.enum(["local", "external"]),
  endpoint_url: z.string().max(200).regex(/^(|https?:\/\/\S+)$/),
  model: z.string().max(120),
  features: z.record(z.enum(FEATURES), z.boolean()),
  per_user_daily: z.number().int().min(1).max(1000),
  global_daily: z.number().int().min(1).max(100000),
  keep_text: z.boolean(),
  redact: z.array(z.string().min(1).max(100)).max(50),
}).strict();
const putBody = configBody.extend({ reason: z.string().trim().min(3).max(1000) }).strict();
const keyBody = z.object({ key: z.string().min(8).max(500), reason: z.string().trim().min(3).max(1000) }).strict();

export interface AiState extends Record<string, unknown> {
  enabled: boolean; features: Record<string, boolean>; can_edit: boolean; version?: number; has_key?: boolean;
}

/**
 * AI foundation (migration 1661, contract 0.15.1661). The configuration is the guarded setting ai.config (off by default);
 * the provider key is stored encrypted (the database only holds ciphertext, the API never returns it); every call is a row
 * of ai_calls (the per-use audit). The model runs with the calling user's own permissions: a feature builds its prompt from
 * rows the caller can already see, and the client only sends text.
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
    const endpointError = body.endpoint_url ? await checkAiEndpoint(body) : null;
    if (endpointError) throw problems.validation([{ path: "/endpoint_url", code: "invalid", message: `This endpoint is not allowed in ${body.mode} mode (${endpointError}).` }]);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_ai_config(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  async setKey(auth: AuthContext, raw: unknown): Promise<AiState> {
    const b = parse(keyBody, raw);
    await this.access.requireAdmin("ai", "edit");
    await this.stepUp.require(auth);
    const key = this.encKey();
    return this.one(Prisma.sql`SELECT admin_set_ai_key(${encryptSecret(key, "ai_provider", Buffer.from(b.key, "utf8"))}::text, ${b.reason}::text) AS r`);
  }

  async callsOfDay(day: string | undefined): Promise<{ items: unknown[] }> {
    await this.access.requireAdmin("ai", "edit");
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw problems.validation([{ path: "/day", code: "invalid", message: "A date." }]);
    return { items: await this.one<unknown[]>(Prisma.sql`SELECT ai_calls_of_day(${day ?? null}::date) AS r`) };
  }

  private encKey() {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  /** The current configuration and the decrypted provider key, for a call. Never exposed over HTTP. */
  private async connection(): Promise<{ cfg: AiConfig; key: string | null }> {
    const cfg = await this.one<AiConfig>(Prisma.sql`SELECT ai_cfg() AS r`);
    const enc = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT ai_key_enc() AS r`);
    const key = enc[0]?.r ? decryptSecret(this.encKey(), "ai_provider", enc[0].r).toString("utf8") : null;
    return { cfg, key };
  }

  /**
   * Runs one AI call for the signed-in user: the door checks the switches, the right and the daily caps and writes the
   * audit row; the model answer comes back as plain text (never saved anywhere by the client itself). Throws the door's
   * problem on a refusal. Used by the feature endpoints and the tests.
   */
  async runFeature(feature: AiFeature, prompt: string): Promise<{ id: string; text: string }> {
    const { cfg, key } = await this.connection();
    const clean = redactText(prompt, cfg.redact ?? []);
    const callId = await this.one<string>(Prisma.sql`SELECT ai_call_begin(${feature}::text, ${cfg.model}::text, ${Buffer.byteLength(clean)}::int, ${clean}::text) AS r`);
    try {
      const reply = await callModel(cfg, key, clean);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, 'ok'::text, ${reply.responseBytes}::int, ${null}::text, ${reply.text}::text)`);
      return { id: callId, text: reply.text };
    } catch (e) {
      const code = e instanceof Error ? e.message.slice(0, 60) : "error";
      await this.db.tx.$executeRaw(Prisma.sql`SELECT ai_call_finish(${callId}::uuid, 'error'::text, ${0}::int, ${code}::text, ${null}::text)`);
      throw new ProblemException(502, 'internal_error', { detail: `The model could not be reached (${code}).` });
    }
  }
}
