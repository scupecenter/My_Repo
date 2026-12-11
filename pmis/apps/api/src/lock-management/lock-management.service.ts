import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { StepUpService } from "../auth/step-up.service";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DbService } from "../db/db.service";

/** Contract 0.15.10442 (migration 10442, C4-3): lock management — bulk lock/unlock, statistics, stale review, export. */
export const BULK_KINDS = ["wh_item", "wh_movement", "daily_plan", "daily_plan_row", "register_record", "site", "company", "task", "snag", "document", "project", "baseline", "gate", "benefit", "contract", "risk"] as const;
const kindSchema = z.enum(BULK_KINDS);
const reasonSchema = z.object({ reason: z.string().trim().min(3).max(2000) }).passthrough();
const bulkSchema = z.object({
  kind: kindSchema,
  targets: z.array(uuidSchema).min(1).max(1000),
  reason: z.string().trim().min(3).max(2000),
}).strict();
const bulkSettingsSchema = z.object({
  max_records: z.number().int().min(1).max(1000),
  reason: z.string().trim().min(3).max(2000),
}).strict();

/**
 * The management of locks. A bulk action is atomic: the database validates every record
 * first (same right as locking, plus the transition validity) and applies nothing when any
 * record fails; the refusal carries the per-record report, and every applied record gets
 * one audit row linked by the bulk_action_id.
 */
@Injectable()
export class LockManagementService {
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

  async settings(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT lock_bulk_settings_json() AS j`);
  }

  async saveSettings(auth: AuthContext, ifMatch: string | undefined, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = parse(bulkSettingsSchema, rawBody ?? {});
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT admin_set_lock_bulk_settings(${JSON.stringify({ max_records: body.max_records })}::jsonb, ${body.reason}::text, ${etag}::int) AS j`);
  }

  /** Open locks by kind, the oldest lock, the top lockers, the open column locks. */
  async stats(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT lock_stats() AS j`);
  }

  /** The open locks older than the review age (days), oldest first. */
  async stale(daysRaw: unknown): Promise<Record<string, unknown>> {
    const days = daysRaw === undefined || daysRaw === "" ? null : parse(z.number().int().min(0).max(3650), Number(daysRaw));
    return this.one(Prisma.sql`SELECT lock_stale_list(${days}::integer) AS j`);
  }

  /** The open locks (records + columns) for the export, as JSON or CSV. */
  async exportList(formatRaw: unknown): Promise<{ format: string; filename: string; content: string }> {
    const format = formatRaw === "csv" ? "csv" : "json";
    const j = await this.one(Prisma.sql`SELECT lock_open_list() AS j`);
    const records = Array.isArray((j as { records?: unknown[] }).records) ? (j as { records: Record<string, unknown>[] }).records : [];
    const columns = Array.isArray((j as { columns?: unknown[] }).columns) ? (j as { columns: Record<string, unknown>[] }).columns : [];
    if (format === "json") {
      return { format, filename: "open-locks.json", content: JSON.stringify({ records, columns }, null, 2) };
    }
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = ["kind,target_id,reason,locked_at,locked_by,label"];
    for (const r of records) lines.push([r.kind, r.target_id, r.reason, r.locked_at, r.locked_by, r.label].map(esc).join(","));
    for (const c of columns) lines.push([`${c.kind}_column`, `${c.kind}.${c.field}`, c.reason, c.locked_at, c.locked_by, ""].map(esc).join(","));
    return { format, filename: "open-locks.csv", content: lines.join("\n") + "\n" };
  }

  async bulkSet(auth: AuthContext, rawBody: unknown, locked: boolean): Promise<Record<string, unknown>> {
    const body = parse(bulkSchema, rawBody ?? {});
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT lock_bulk_set(${body.kind}::text, ${body.targets}::uuid[], ${locked}::boolean, ${body.reason}::text) AS j`);
  }
}
