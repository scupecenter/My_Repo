import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { mapDbError } from '../common/db-errors';
import { parse } from '../common/zod';
import type { Query } from '../common/query';
import { DbService } from '../db/db.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { parsePmoScope } from './pmo-reports.scope';

const metricBody = z.object({
  title_en: z.string().trim().min(1).max(120),
  title_ar: z.string().trim().min(1).max(120),
  definition_en: z.string().trim().min(1).max(1000),
  definition_ar: z.string().trim().min(1).max(1000),
  kind: z.enum(['direct', 'weighted', 'derived']),
  formula: z.string().trim().min(1).max(500),
  inputs: z.array(z.object({ name: z.string().max(60), source: z.string().max(60) }).strict()).max(20),
  source: z.enum(['sites', 'dash_project_status', 'dictionary']),
  drill: z.enum(['sites', 'values', 'none']),
  unit: z.enum(['count', 'percent', 'ratio', 'days', 'sites', 'currency', 'score']),
  active: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const settingsBody = z.object({
  enabled: z.boolean().optional(),
  odata_enabled: z.boolean().optional(),
  scheduled_enabled: z.boolean().optional(),
  unattended: z.boolean(),
  default_window_days: z.number().int().min(1).max(90),
  max_rows: z.number().int().min(10).max(500),
  drill_limit: z.number().int().min(1).max(500).optional(),
  max_schedules_per_owner: z.number().int().min(1).max(100).optional(),
  run_retention_days: z.number().int().min(30).max(3650).optional(),
  notify_on_run: z.boolean().optional(),
  notify_on_failure: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

export interface PmoDictionary {
  items: Record<string, unknown>[];
  stored_items?: Record<string, unknown>[];
  source?: string;
  value_door?: string;
  updated_at: string | null;
  updated_by: Record<string, unknown> | null;
  version: number;
  can_edit: boolean;
}

/**
 * The PMO metrics dictionary, one metric's value and drill-down, the portfolio aggregation and the report settings
 * (contract 0.15.9649, migration 9649). The database owns every check; this service is a thin wrapper. Reads need the
 * dashboard view right; the figures come from the shared scope (region, as-of, the dashboard filter set), so the
 * dashboard, the OData datasets and a scheduled run report the same figures.
 */
@Injectable()
export class MetricsDictionaryService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly dash: DashboardService,
  ) {}

  /** GET /pmo-reports/metrics: every metric with its definition, formula, inputs and unit. */
  async dictionary(): Promise<PmoDictionary> {
    await this.access.requireRegions('dashboard', 'view');
    return this.one<PmoDictionary>(Prisma.sql`SELECT pmo_metrics_json() AS r`);
  }

  /** GET /pmo-reports/metrics/:key: one definition, or 404. */
  async metric(key: string): Promise<Record<string, unknown>> {
    const d = await this.dictionary();
    const item = d.items.find((i) => i.key === key) ?? (d.stored_items ?? []).find((i) => i.key === key);
    if (!item) throw new ProblemException(404, 'not_found', { detail: 'There is no metric with this key.' });
    return item;
  }

  /** PUT /pmo-reports/metrics/:key: the database checks the settings-edit right, the reason and the version, and audits the change. */
  async saveMetric(auth: AuthContext, ifMatch: string | undefined, key: string, raw: unknown): Promise<PmoDictionary> {
    const b = parse(metricBody, raw);
    const version = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...body } = b;
    return this.one<PmoDictionary>(
      Prisma.sql`SELECT admin_set_pmo_metric(${key}::text, ${JSON.stringify(body)}::jsonb, ${reason}::text, ${version}::int) AS r`,
    );
  }

  /** DELETE /pmo-reports/metrics/:key: refused with 409 while a schedule uses the metric. */
  async deleteMetric(auth: AuthContext, ifMatch: string | undefined, key: string, rawReason: unknown): Promise<PmoDictionary> {
    const reason = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), { reason: rawReason }).reason;
    const version = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.one<PmoDictionary>(
      Prisma.sql`SELECT admin_delete_pmo_metric(${key}::text, ${reason}::text, ${version}::int) AS r`,
    );
  }

  /** GET /pmo-reports/metrics/:key/value: the value, with the formula, the inputs and the coverage ratio of a weighted indicator. */
  async value(key: string, rawQuery: Query): Promise<Record<string, unknown>> {
    await this.access.requireRegions('dashboard', 'view');
    const s = parsePmoScope(rawQuery);
    return this.dash.withSiteSet(rawQuery, () =>
      this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_metric_value_unified(${key}::text, ${s.regionId ?? null}::int, ${s.asOf}::date) AS r`),
    );
  }

  /** GET /pmo-reports/metrics/:key/drill: the records behind the value; a direct count comes from the same query the drill-down lists. */
  async drill(key: string, rawQuery: Query): Promise<Record<string, unknown>> {
    await this.access.requireRegions('dashboard', 'view');
    const s = parsePmoScope(rawQuery);
    const limit = parse(z.object({ limit: z.coerce.number().int().min(1).max(500).optional() }), rawQuery).limit ?? null;
    return this.dash.withSiteSet(rawQuery, () =>
      this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_metric_drill(${key}::text, ${s.regionId ?? null}::int, ${s.asOf}::date, ${limit}::int) AS r`),
    );
  }

  /** GET /pmo-reports/portfolio: the cross-project aggregation for the shared scope. */
  async portfolio(rawQuery: Query): Promise<Record<string, unknown>> {
    await this.access.requireRegions('dashboard', 'view');
    const s = parsePmoScope(rawQuery);
    return this.dash.withSiteSet(rawQuery, () =>
      this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_reports_portfolio_json(${s.regionId ?? null}::int, ${s.asOf}::date) AS r`),
    );
  }

  /** GET /pmo-reports/settings: the scheduled-report switch and defaults, with the version (ETag). */
  async settings(): Promise<Record<string, unknown>> {
    return this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_reports_state() AS r`);
  }

  /** PUT /pmo-reports/settings: the database checks the settings-edit right, the reason and the version, and audits the change. */
  async saveSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(settingsBody, raw);
    const version = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...body } = b;
    const cur = await this.settings();
    const merged = {
      enabled: body.enabled ?? cur.enabled ?? true,
      odata_enabled: body.odata_enabled ?? cur.odata_enabled ?? true,
      scheduled_enabled: body.scheduled_enabled ?? cur.scheduled_enabled ?? true,
      drill_limit: body.drill_limit ?? cur.drill_limit ?? 100,
      max_schedules_per_owner: body.max_schedules_per_owner ?? cur.max_schedules_per_owner ?? 20,
      run_retention_days: body.run_retention_days ?? cur.run_retention_days ?? 365,
      notify_on_run: body.notify_on_run ?? cur.notify_on_run ?? false,
      notify_on_failure: body.notify_on_failure ?? cur.notify_on_failure ?? true,
      ...body,
    };
    return this.one<Record<string, unknown>>(
      Prisma.sql`SELECT admin_set_pmo_reports(${JSON.stringify(merged)}::jsonb, ${reason}::text, ${version}::int) AS r`,
    );
  }

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT pmo_reports_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmo_reports_call`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmo_reports_call`;
      throw p;
    }
  }
}
