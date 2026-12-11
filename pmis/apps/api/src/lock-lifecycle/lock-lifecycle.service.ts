import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Contract 0.15.10441 (migration 10441, C4-2): lock lifecycle and modes — auto-lock on state, warning mode, scheduled locks, default expiry, gate expiry. */
export const LIFECYCLE_KINDS = ["wh_item", "wh_movement", "daily_plan", "daily_plan_row", "register_record", "site", "company", "task", "snag", "document", "project", "baseline", "gate", "benefit", "contract", "risk"] as const;
const kindSchema = z.enum(LIFECYCLE_KINDS);
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const ruleSchema = z.object({
  kind: kindSchema,
  state: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(3).max(2000),
  enabled: z.boolean().default(true),
}).strict();
const settingsSchema = z.object({
  auto_lock_on: z.array(ruleSchema).max(100).optional(),
  warn_mode: z.record(kindSchema, z.enum(["block", "warn"])).optional(),
  default_expiry_days: z.number().int().min(0).max(3650).nullable().optional(),
  stale_review_days: z.number().int().min(1).max(3650).optional(),
  gate_lock_expiry: z.boolean().optional(),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const checkSchema = z.object({
  fields: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  is_delete: z.boolean().default(false),
}).strict();
const scheduleSchema = z.object({
  locked: z.literal(true),
  reason: z.string().trim().min(3).max(2000),
  starts_at: z.string().datetime(),
  ends_at: z.string().datetime().nullable().optional(),
  expiry_rule: z.enum(["next_gate"]).nullable().optional(),
  gate_project_id: uuidSchema.nullable().optional(),
  gate_id: uuidSchema.nullable().optional(),
  mode: z.enum(["block", "warn"]).default("block"),
  confirm_no_expiry: z.boolean().default(false),
}).strict();

/**
 * The lifecycle of a lock. The database decides: an auto-lock rule fires only for its
 * (kind, state), a warning never covers a delete, a scheduled lock becomes a lock row only
 * when its start arrives (the hourly tick), and a gate lock expires at the next gate.
 * A transition never fails because of a lock rule: the auto-lock hook returns a skipped
 * outcome instead of raising.
 */
@Injectable()
export class LockLifecycleService {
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

  /** The lifecycle settings: auto-lock rules, warn mode per kind, default expiry, stale review days, gate expiry. */
  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT lock_lifecycle_settings_json() AS j`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(settingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...rest } = body;
    return this.one(Prisma.sql`SELECT admin_set_lock_lifecycle_settings(${JSON.stringify(rest)}::jsonb, ${reason}::text, ${etag}::int) AS j`);
  }

  /** ok | warn | block for a write on a locked target. A delete is always a block. */
  async check(kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(checkSchema, rawBody ?? {});
    return this.one(Prisma.sql`SELECT ent_lock_check_warn(${kind}::text, ${id}::uuid, ${JSON.stringify(body.fields)}::jsonb, ${body.is_delete}::boolean) AS j`);
  }

  /** Record an explicit override of a warning (audited, with the reason). The lock stays. */
  async override(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(reasonSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_warn_override(${kind}::text, ${id}::uuid, ${JSON.stringify([])}::jsonb, ${body.reason}::text) AS j`);
  }

  /** Schedule a lock: a schedule row now, a lock row when its start arrives. */
  async schedule(auth: AuthContext, kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(scheduleSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_set_scheduled(${kind}::text, ${id}::uuid, ${body.locked}::boolean, ${body.reason}::text, ${body.starts_at}::timestamptz, ${body.ends_at ?? null}::timestamptz, ${body.expiry_rule ?? null}::text, ${body.gate_project_id ?? null}::uuid, ${body.gate_id ?? null}::uuid, ${body.mode}::text, ${body.confirm_no_expiry}::boolean) AS j`);
  }

  /** The auto-lock hook for a workflow transition (kind, id, new state, transition name). Never raises for a lock rule. */
  async applyAuto(kindRaw: string, idRaw: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const kind = parse(kindSchema, kindRaw);
    const id = parse(uuidSchema, idRaw);
    const body = parse(z.object({ state: z.string().trim().min(1).max(64), transition: z.string().trim().min(1).max(128) }).strict(), rawBody ?? {});
    return this.one(Prisma.sql`SELECT lock_apply_auto_on_transition(${kind}::text, ${id}::uuid, ${body.state}::text, ${body.transition}::text) AS j`);
  }

  /** Expire the gate locks of one project at its next gate (System Admin, step-up). */
  async expireGate(auth: AuthContext, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(z.object({ project_id: uuidSchema, gate_id: uuidSchema }).strict(), rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_expire_gate_locks(${body.project_id}::uuid, ${body.gate_id}::uuid) AS j`);
  }
}
