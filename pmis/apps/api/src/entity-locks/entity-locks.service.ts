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
/** Migration 10200: the record kinds and the PMO kinds. These are the kind strings L4-1 extends entity_locks with. */
export const RECORD_LOCK_KINDS = ["site", "company", "task", "snag", "document", "project", "baseline", "gate", "benefit", "contract", "risk"] as const;
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const kindSchema = z.enum(LOCK_KINDS);
const columnKindSchema = z.enum(COLUMN_LOCK_KINDS);
const fieldSchema = z.string().trim().min(1).max(64);
const recordKindSchema = z.enum(RECORD_LOCK_KINDS);
const unlockRequestSchema = z.object({ kind: recordKindSchema, id: uuidSchema, reason: z.string().trim().min(3).max(2000) });
const unlockDecideSchema = z.object({ approve: z.boolean(), reason: z.string().trim().min(3).max(2000) }).passthrough();
const unlockStatusSchema = z.enum(["pending", "approved", "denied"]);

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
    await this.runValue(sql);
  }

  private async runValue<T>(sql: Prisma.Sql): Promise<T[]> {
    await this.db.tx.$executeRaw`SAVEPOINT ent_lock`;
    try {
      const r = await this.db.tx.$queryRaw<T[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT ent_lock`;
      return r;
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

  /** Migration 10200: the open unlock requests, optionally of one status. The database decides who may ask and who may decide. */
  async listUnlockRequests(statusRaw: unknown): Promise<unknown[]> {
    const status = statusRaw === undefined || statusRaw === "" ? null : parse(unlockStatusSchema, statusRaw);
    const r = await this.db.tx.$queryRaw<{ j: unknown[] }[]>(Prisma.sql`SELECT record_lock_unlock_requests_json(${status}::text) AS j`);
    return r[0]!.j;
  }

  /** Migration 10200: ask for the unlock of a locked record (break-glass). No step-up: the request changes nothing; the decision does. */
  async requestUnlock(rawBody: unknown): Promise<{ id: string }> {
    const body = parse(unlockRequestSchema, rawBody ?? {});
    const r = await this.runValue<{ id: string }>(Prisma.sql`SELECT record_lock_unlock_request(${body.kind}::text, ${body.id}::uuid, ${body.reason}::text) AS id`);
    return { id: r[0]!.id };
  }

  /** Migration 10200: decide an unlock request. System Admin only, with step-up; an approval unlocks through ent_lock_set. */
  async decideUnlock(auth: AuthContext, idRaw: string, rawBody: unknown): Promise<{ id: string; approved: boolean }> {
    const id = parse(uuidSchema, idRaw);
    const body = parse(unlockDecideSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    await this.run(Prisma.sql`SELECT record_lock_unlock_decide(${id}::uuid, ${body.approve}::boolean, ${body.reason}::text)`);
    return { id, approved: body.approve };
  }
}
