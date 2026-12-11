import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { parseIfMatch } from '../common/etag';
import { DbService } from '../db/db.service';

/**
 * Report Center intelligence core (10121, R1-6, #837, #828): computed
 * portfolio/project health, EVM and forecasting. The database owns the
 * computation (report_intelligence_compute) and the settings validation
 * (admin_set_reports_intelligence); this service only shapes the call.
 * Health is COMPUTED — schedule + finance + scope + resources + risks +
 * benefits subscores, weighted — there is no hand-entered health anywhere.
 * The PMO adapters (J-1 metric dictionary, J-3 EVM, J-4 Monte Carlo)
 * activate in the database the moment those PRs land; until then the
 * engine computes from the main tables and says what is missing.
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
  evm: z.object({
    spi_warn: z.number().min(0.5).max(1).optional(),
    spi_crit: z.number().min(0.5).max(1).optional(),
    cpi_warn: z.number().min(0.5).max(1).optional(),
    cpi_crit: z.number().min(0.5).max(1).optional(),
  }).strict().optional(),
  health_bands: z.object({
    on_track_min: z.number().int().min(1).max(100).optional(),
    at_risk_min: z.number().int().min(1).max(100).optional(),
  }).strict().optional(),
  health_weights: z.object({
    schedule: z.number().min(0).max(1).optional(),
    finance: z.number().min(0).max(1).optional(),
    scope: z.number().min(0).max(1).optional(),
    resources: z.number().min(0).max(1).optional(),
    risks: z.number().min(0).max(1).optional(),
    benefits: z.number().min(0).max(1).optional(),
  }).strict().optional(),
  s_curve_points: z.number().int().min(2).max(52).optional(),
  snapshot_retention_days: z.number().int().min(30).max(3650).optional(),
}).strict();

@Injectable()
export class ReportIntelligenceService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async requireReader(auth: AuthContext): Promise<void> {
    if (await this.access.isSystemAdmin()) return;
    if (!(await this.access.hasGrant(auth, 'reports', 'view'))) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'You cannot use reports.' });
    }
  }

  /** GET /reports/intelligence/settings: the intelligence settings (admin.settings delegation, enforced in the DB). */
  async getSettings() {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT reports_intelligence_json() AS j`);
    return rows[0]!.j;
  }

  /** PUT /reports/intelligence/settings: guarded update (reason + If-Match, enforced in the DB). */
  async setSettings(raw: unknown, ifMatch: string | undefined) {
    const b = parse(settingsSchema, raw);
    const { reason, ...body } = b;
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_set_reports_intelligence(${JSON.stringify(body)}::jsonb, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`);
    return rows[0]!.j;
  }

  /** POST /reports/intelligence/compute: compute + store one snapshot for a scope. */
  async compute(auth: AuthContext, raw: unknown) {
    await this.requireReader(auth);
    const b = parse(computeSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_intelligence_compute(${b.scope_key}::text, ${b.ref_date ?? null}::date) AS j`);
    return rows[0]!.j;
  }

  /** GET /reports/intelligence/snapshot?scope_key=&ref_date=: the latest stored snapshot for a scope. */
  async get(auth: AuthContext, scopeKey: string, refDate?: string) {
    await this.requireReader(auth);
    const key = parse(scopeKeySchema, scopeKey);
    const ref = parse(dateSchema, refDate ?? null);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_intelligence_get(${key}::text, ${ref ?? null}::date) AS j`);
    return rows[0]!.j;
  }

  /** GET /reports/intelligence/portfolio/:id?ref_date=: the portfolio section of the stored snapshot. */
  async portfolio(auth: AuthContext, portfolioId: string, refDate?: string) {
    await this.requireReader(auth);
    const id = parse(uuidSchema, portfolioId);
    const ref = parse(dateSchema, refDate ?? null);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT report_portfolio_intelligence_json(${id}::uuid, ${ref ?? null}::date) AS j`);
    return rows[0]!.j;
  }
}
