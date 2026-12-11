import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import type { AuthContext } from "../auth/auth.types";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";

/** Migration 10020 (L4-1): the locks.records settings door. System Admin only; a reason, step-up and If-Match version, audited by the database. */
const valueSchema = z
  .object({
    enabled: z.boolean().optional(),
    excluded_kinds: z
      .array(
        z.enum(["site", "company", "task", "snag", "document", "project", "baseline", "gate", "benefit", "contract", "risk"]),
      )
      .max(20)
      .optional(),
    default_expiry_days: z.number().int().min(1).max(3650).nullable().optional(),
    stale_review_days: z.number().int().min(1).max(3650).optional(),
    notify_followers: z.boolean().optional(),
    who_may_lock: z.enum(["scope_admin", "sysadmin_only"]).optional(),
  })
  .strict();
const saveSchema = z.object({ value: valueSchema, reason: z.string().trim().min(3).max(2000), version: z.number().int().nullable().optional() }).strict();

export interface RecordLocksSettings {
  enabled: boolean;
  excluded_kinds: string[];
  default_expiry_days: number | null;
  stale_review_days: number;
  notify_followers: boolean;
  who_may_lock: string;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

@Injectable()
export class RecordLocksSettingsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /settings/record-locks: the effective record-lock settings. */
  async get(auth: AuthContext): Promise<RecordLocksSettings> {
    await this.access.requireAdmin("admin.settings", "view");
    void auth;
    const r = await this.db.tx.$queryRaw<{ j: RecordLocksSettings }[]>(Prisma.sql`SELECT locks_records_json() AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/record-locks: save (partial merge in the database). */
  async save(auth: AuthContext, raw: unknown): Promise<RecordLocksSettings> {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(saveSchema, raw);
    await this.stepUp.require(auth);
    const r = await this.db.tx.$queryRaw<{ j: RecordLocksSettings }[]>(
      Prisma.sql`SELECT admin_save_record_locks(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
    return r[0]!.j;
  }
}
