import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const row = z
  .object({
    register_key: z.string().min(1).max(60),
    role: z.string().trim().min(1).max(80),
    level: z.number().int().min(1).max(3),
    max_amount: z.number().min(0).max(1e12),
    amount_field: z.string().min(1).max(60),
  })
  .strict();
const putSchema = z.object({ reason: z.string().trim().min(3).max(1000), rows: z.array(row).max(200) }).strict();

interface LimitsJson {
  version: number;
  rows: unknown[];
  updated_at: string | null;
  updated_by: string | null;
  can_edit: boolean;
}

/**
 * Migration 1420 (FINAL-S5 part 3): the approval limits (setting approvals.limits). Read by every signed-in user; written by a System Admin with a reason, step-up
 * and If-Match, audited by the database (admin_save_approval_limits). The check runs in reg_transition_record when a record is approved.
 */
@Injectable()
export class ApprovalLimitsService {
  constructor(private readonly db: DbService, private readonly stepUp: StepUpService) {}

  private async dto(j: LimitsJson) {
    let updated_by: { id: string; display_name: string } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string }[]>(Prisma.sql`SELECT display_name FROM users WHERE id = ${j.updated_by}::uuid`);
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? '' };
    }
    return { rows: j.rows, version: j.version, updated_at: j.updated_at, updated_by, can_edit: j.can_edit };
  }

  /** GET /settings/approvals/limits */
  async get() {
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>(Prisma.sql`SELECT approvals_limits_json() AS j`);
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/approvals/limits */
  async put(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.stepUp.require(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>(Prisma.sql`
      SELECT admin_save_approval_limits(${JSON.stringify(b.rows)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.dto(r[0]!.j);
  }
}

