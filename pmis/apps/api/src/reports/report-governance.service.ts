import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { parseIfMatch } from '../common/etag';
import { DbService } from '../db/db.service';

/**
 * Report Center intelligence governance (10122, R1-7, #836, #838): risk,
 * benefits-realization, stage-gate and resource governance snapshots. The
 * database owns the computation (report_governance_compute) and the
 * settings validation (admin_set_reports_intelligence_governance); this
 * service only shapes the call. The four blocks read the PMO sources
 * (#3869 risks, #3864 benefits, #3871 gates, #3868 allocation, J-4
 * capacity) the moment those PRs land; until then each block reports
 * itself unavailable and says what is missing. The gate decision log is
 * READ-ONLY here — gate decisions are made only through the PMO gate
 * workflow, never from a report snapshot.
 */
const scopeKeySchema = z.string().regex(/^(all|portfolio:[0-9a-fA-F-]{36}|project:[0-9a-fA-F-]{36}|site:[0-9a-fA-F-]{36})$/);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish();

const computeSchema = z.object({
  scope_key: scopeKeySchema,
  ref_date: dateSchema,
}).strict();

const settingsSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  enabled: z.boolean().optional(),
  risk: z.object({
    exposure_warn: z.number().int().min(0).max(10000).optional(),
    exposure_crit: z.number().int().min(0).max(10000).optional(),
    top_n: z.number().int().min(1).max(25).optional(),
    trend_weeks: z.number().int().min(4).max(52).optional(),
  }).strict().optional(),
  benefits: z.object({
    realization_warn: z.number().int().min(0).max(100).optional(),
    review_due_days: z.number().int().min(1).max(365).optional(),
  }).strict().optional(),
  gates: z.object({
    due_days: z.number().int().min(1).max(365).optional(),
  }).strict().optional(),
  resources: z.object({
    load_warn: z.number().int().min(0).max(200).optional(),
    load_crit: z.number().int().min(0).max(200).optional(),
    forecast_horizon_weeks: z.number().int().min(1).max(52).optional(),
  }).strict().optional(),
  snapshot_retention_days: z.number().int().min(30).max(3650).optional(),
}).strict();

@Injectable()
export class ReportGovernanceService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireReader(auth: AuthContext): Promise<void> {
    if (await this.access.isSystemAdmin()) return;
    if (!(await this.access.hasGrant(auth, 'reports', 'view'))) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use reports.' });
    }
  }

  /** GET /reports/governance/settings: the governance settings (admin.settings delegation, enforced in the DB). */
  async getSettings() {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT reports_intelligence_governance_json() AS j`);
    return rows[0]!.j;
  }

  /** PUT /reports/governance/settings: guarded update (reason + If-Match, enforced in the DB). */
  async setSettings(raw: unknown, ifMatch: string | undefined) {
    const b = parse(settingsSchema, raw);
    const { reason, ...body } = b;
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_set_reports_intelligence_governance(${JSON.stringify(body)}::jsonb, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`);
    return rows[0]!.j;
  }

  /** POST /reports/governance/compute: compute + store one governance snapshot for a scope. */
  async compute(auth: AuthContext, raw: unknown) {
    await this.requireReader(auth);
    const b = parse(computeSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_governance_compute(${b.scope_key}::text, ${b.ref_date ?? null}::date) AS j`);
    return rows[0]!.j;
  }

  /** GET /reports/governance/snapshot?scope_key=&ref_date=: the latest stored governance snapshot for a scope. */
  async get(auth: AuthContext, scopeKey: string, refDate?: string) {
    await this.requireReader(auth);
    const key = parse(scopeKeySchema, scopeKey);
    const ref = parse(dateSchema, refDate ?? null);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_governance_get(${key}::text, ${ref ?? null}::date) AS j`);
    return rows[0]!.j;
  }
}
