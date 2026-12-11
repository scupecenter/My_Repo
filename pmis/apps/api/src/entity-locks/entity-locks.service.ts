import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Migration 0565: the lock kinds. The Warehouse kinds are used from 0565, the Daily Plan kinds from 0566. */
/** Contract 0.15.10440 (migration 10440, C4-1): the five record kinds whose columns can be locked. */
export const RECORD_COLUMN_KINDS = ["site", "company", "task", "snag", "document"] as const;
export const LOCK_KINDS = ["wh_item", "wh_movement", "daily_plan", "daily_plan_row"] as const;
export const COLUMN_LOCK_KINDS = ["wh_item", "wh_movement", "daily_plan_row", "site", "company", "task", "snag", "document"] as const;
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const kindSchema = z.enum(LOCK_KINDS);
const columnKindSchema = z.enum(COLUMN_LOCK_KINDS);
const recordColumnKindSchema = z.enum(RECORD_COLUMN_KINDS);
const columnSettingsSchema = z.object({
  settings: z.array(z.object({ kind: recordColumnKindSchema, enabled: z.boolean() }).strict()).max(5),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const fieldSchema = z.string().trim().min(1).max(64);

/**
 * Locks of the Warehouse and the Daily Plan, on the model of the register locks (0103): the same administer right, reason, audit and step-up.
 * The database decides (ent_lock_set / ent_column_lock_set); a locked target or column answers 403 register_locked from the writers.
 */
@Injectable()
export class EntityLocksService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
  ) {}

  private async run(sql: Prisma.Sql): Promise<void> {
    await this.db.tx.$executeRaw`SAVEPOINT ent_lock`;
    try {
      await this.db.tx.$queryRaw(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT ent_lock`;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT ent_lock`;
      throw p;
    }
  }

  /** Open locks (record and column), optionally of one kind. A lock whose target no longer exists is not listed. */
  async list(kindRaw: unknown): Promise<{ records: unknown[]; columns: unknown[] }> {
    const kind = kindRaw === undefined || kindRaw === "" ? null : parse(kindSchema, kindRaw);
    const r = await this.db.tx.$queryRaw<{ j: { records: unknown[]; columns: unknown[] } }[]>(Prisma.sql`SELECT ent_lock_list(${kind}::text) AS j`);
    return r[0]!.j;
  }

  async setLock(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown, locked: boolean): Promise<{ kind: string; id: string; locked: boolean }> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(reasonSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    await this.run(Prisma.sql`SELECT true AS r FROM (SELECT ent_lock_set(${kind}::text, ${id}::uuid, ${locked}::boolean, ${body.reason}::text)) v`);
    return { kind, id, locked };
  }

  async setColumnLock(auth: AuthContext, kindRaw: string, fieldRaw: string, rawBody: unknown, locked: boolean): Promise<{ kind: string; field: string; locked: boolean }> {
    const kind = parse(columnKindSchema, kindRaw);
    const field = parse(fieldSchema, fieldRaw);
    const body = parse(reasonSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    await this.run(Prisma.sql`SELECT true AS r FROM (SELECT ent_column_lock_set(${kind}::text, ${field}::text, ${locked}::boolean, ${body.reason}::text)) v`);
    return { kind, field, locked };
  }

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

  /**
   * The lock state of one record: its record lock (if any) plus its open column locks.
   * The five kinds read here even before L4-1 opens their record-lock door: locked is
   * false until then, and the open column locks are listed.
   */
  async state(kindRaw: string, idRaw: string): Promise<Record<string, unknown>> {
    const kind = parse(z.enum([...LOCK_KINDS, ...RECORD_COLUMN_KINDS]), kindRaw);
    const id = parse(uuidSchema, idRaw);
    return this.one(Prisma.sql`SELECT ent_lock_state(${kind}::text, ${id}::uuid) AS j`);
  }

  /** The per-kind column-lock enable switches (off by default), with the version for If-Match. */
  async columnSettings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT column_lock_settings_json() AS j`);
  }

  async saveColumnSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(columnSettingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const switches: Record<string, boolean> = {};
    for (const s of body.settings) switches[s.kind] = s.enabled;
    return this.one(Prisma.sql`SELECT admin_set_column_lock_settings(${JSON.stringify(switches)}::jsonb, ${body.reason}::text, ${etag}::int) AS j`);
  }
}
