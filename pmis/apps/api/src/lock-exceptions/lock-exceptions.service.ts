import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Contract 0.15.10460 (migration 10460, C4-4): per-person/per-role exceptions to a record lock, and the documented copy behaviour. */
export const EXCEPTION_KINDS = ["site", "company", "task", "snag", "document", "wh_item", "wh_movement", "daily_plan", "daily_plan_row", "register_record"] as const;
const kindSchema = z.enum(EXCEPTION_KINDS);
const subjectSchema = z.object({
  subject_kind: z.enum(["person", "role"]),
  subject_id: uuidSchema,
  fields: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const settingsSchema = z.object({
  settings: z.array(z.object({ kind: kindSchema, enabled: z.boolean() }).strict()).max(20),
  reason: z.string().trim().min(3).max(2000),
}).strict();

/**
 * Exceptions live on the lock, not on the record: an exception lets one person or one role edit the listed fields of a locked record
 * (an empty field list means every field). It never covers a delete or an unlock, and it applies only when enabled for the kind
 * (lock_exception_settings, off by default). A copy of a locked record is always unlocked: no lock row, column lock or exception is copied.
 */
@Injectable()
export class LockExceptionsService {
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

  /** Open exceptions on one target, with the subject names resolved. */
  async list(kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    return this.one(Prisma.sql`SELECT lock_exception_list(${kind}::text, ${id}::uuid) AS j`);
  }

  /** What the caller may edit on this target under an exception (null fields = nothing, 'all' = every field). */
  async fieldsFor(auth: AuthContext, kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    void auth;
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    return this.one(Prisma.sql`SELECT lock_exception_fields_for(${kind}::text, ${id}::uuid) AS j`);
  }

  async add(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(subjectSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_exception_set(${kind}::text, ${id}::uuid, ${body.subject_kind}::text, ${body.subject_id}::uuid, ${body.fields}::text[], true, ${body.reason}::text) AS j`);
  }

  async remove(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(subjectSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_exception_set(${kind}::text, ${id}::uuid, ${body.subject_kind}::text, ${body.subject_id}::uuid, ${body.fields}::text[], false, ${body.reason}::text) AS j`);
  }

  /** The copy contract: the source may be locked, the copy never is. A copy dialog reads this before it copies. */
  async copyState(kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    return this.one(Prisma.sql`SELECT copy_lock_state(${kind}::text, ${id}::uuid) AS j`);
  }

  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT lock_exception_settings_json() AS j`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(settingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_save_lock_exception_settings(${JSON.stringify(body.settings)}::jsonb, ${body.reason}::text, ${etag}::int) AS j`);
  }
}
