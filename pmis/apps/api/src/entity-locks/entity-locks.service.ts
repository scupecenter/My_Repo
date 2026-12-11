import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { ProblemException } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Migration 0565: the lock kinds. The Warehouse kinds are used from 0565, the Daily Plan kinds from 0566. */
export const LOCK_KINDS = ["wh_item", "wh_movement", "daily_plan", "daily_plan_row"] as const;
export const COLUMN_LOCK_KINDS = ["wh_item", "wh_movement", "daily_plan_row"] as const;
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const kindSchema = z.enum(LOCK_KINDS);
const columnKindSchema = z.enum(COLUMN_LOCK_KINDS);
const fieldSchema = z.string().trim().min(1).max(64);
/** Migration 10202: the record kinds and the PMO kinds. L4-2 defines the same list as RECORD_LOCK_KINDS; the merge agent keeps one. */
export const LOCK_EVENT_KINDS = ["site", "company", "task", "snag", "document", "project", "baseline", "gate", "benefit", "contract", "risk"] as const;
const lockEventKindSchema = z.enum(LOCK_EVENT_KINDS);
const lockEventActions = ["entity_lock", "entity_unlock", "entity_lock_unlock_request"] as const;
export type LockEvent = { id: string; at: Date; action: string; actor_id: string | null; actor_name: string | null; reason: string | null; before: unknown; after: unknown };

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

  /**
   * Migration 10202: the lock and unlock events of one record, newest first (lock, unlock, unlock request and its decision).
   * Reads the audit log through log_audit_read, so the B4 scope is enforced by the database; one read per action, merged here.
   */
  async lockEvents(kindRaw: string, idRaw: string): Promise<LockEvent[]> {
    const kind = parse(lockEventKindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const rows: LockEvent[] = [];
    for (const action of lockEventActions) {
      const f = { action, entity_type: kind, entity_id: id };
      const r = await this.db.tx.$queryRaw<LockEvent[]>(Prisma.sql`SELECT a.id::text AS id, a.at, a.action, a.actor_id::text AS actor_id, u.display_name AS actor_name, a.reason, a.before, a.after FROM log_audit_read(${JSON.stringify(f)}::jsonb, ${100}::int) a LEFT JOIN public.users u ON u.id = a.actor_id ORDER BY a.at DESC, a.id DESC`);
      rows.push(...r);
    }
    rows.sort((x, y) => (y.at < x.at ? -1 : y.at > x.at ? 1 : Number(y.id) - Number(x.id)));
    return rows.slice(0, 100);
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
}
