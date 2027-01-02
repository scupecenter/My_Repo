import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Contract 0.15.10461 (migration 10461, C4-5): suggestions mode on a locked record. */
export const SUGGESTION_KINDS = ["site", "company", "task", "snag", "document"] as const;
const kindSchema = z.enum(SUGGESTION_KINDS);
const createSchema = z.object({
  field: z.string().trim().min(1).max(64),
  value: z.unknown(),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const decideSchema = z.object({
  accept: z.boolean(),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).strict();
const settingsSchema = z.object({
  presence_enabled: z.boolean(),
  idle_seconds: z.number().int().min(15).max(600),
  reason: z.string().trim().min(3).max(2000),
}).strict();

/**
 * Suggestions never change a locked record directly. A suggestion names the record, the field and the proposed value; only the
 * holder of the lock right can accept or reject it, with a reason, and an accepted value is applied as a system write through the
 * guard. If the lock is lifted, the pending suggestions are void. New suggestions and every decision notify the lock owner and the
 * suggester (kind followed_change; no new notification kind).
 */
@Injectable()
export class RecordSuggestionsService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
  ) {}

  private async one(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      return rows[0]?.j ?? {};
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async raw(sql: Prisma.Sql): Promise<unknown> {
    try {
      return await this.db.tx.$queryRaw(sql);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  /** Suggestions on one record; pending suggestions of a record whose lock was lifted are voided first. */
  async list(kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    await this.raw(Prisma.sql`SELECT suggestion_void_on_unlock(${kind}::text, ${id}::uuid)`);
    const list = await this.one(Prisma.sql`SELECT suggestion_list(${kind}::text, ${id}::uuid) AS j`);
    return { suggestions: (list as { suggestions?: unknown }).suggestions ?? list };
  }

  async create(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(createSchema, rawBody ?? {});
    void auth;
    return this.one(Prisma.sql`SELECT suggestion_create(${kind}::text, ${id}::uuid, ${body.field}::text, ${JSON.stringify(body.value)}::jsonb, ${body.reason}::text) AS j`);
  }

  async decide(auth: AuthContext, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const id = parse(uuidSchema, idRaw);
    const body = parse(decideSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT suggestion_decide(${id}::uuid, ${body.accept}::boolean, ${body.reason}::text) AS j`);
  }

  async withdraw(auth: AuthContext, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const id = parse(uuidSchema, idRaw);
    const body = parse(reasonSchema, rawBody ?? {});
    void auth;
    return this.one(Prisma.sql`SELECT suggestion_withdraw(${id}::uuid, ${body.reason}::text) AS j`);
  }

  async presenceSettings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT record_presence_settings_json() AS j`);
  }

  async savePresenceSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(settingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_save_record_presence_settings(${body.presence_enabled}::boolean, ${body.idle_seconds}::integer, ${body.reason}::text, ${etag}::int) AS j`);
  }
}
