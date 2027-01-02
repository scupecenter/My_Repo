import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { mapDbError } from '../common/db-errors';
import { DbService } from '../db/db.service';
import type { BiColumn, BiDatasetInfo, BiDatasetRead, BiDatasetSource, BiReadParams } from './bi-dataset-source';

const DATASETS: BiDatasetInfo[] = [
  { key: 'pmo_metrics', group: 'pmo', title_en: 'PMO metrics', title_ar: 'مقاييس PMO' },
  { key: 'pmo_portfolio', group: 'pmo', title_en: 'PMO portfolio', title_ar: 'محفظة PMO' },
  // The deletions companion of pmo_portfolio (1842 + 202701021315, docs/spec/bi-feed-sync.md): a deleted site
  // leaves a tombstone row_key = site_id with the site's region; read through bi_tombstones_read under caller RLS.
  { key: 'pmo_portfolio__deletes', group: 'pmo', title_en: 'PMO portfolio deletions', title_ar: 'محذوفات محفظة PMO' },
  { key: 'pmo_report_runs', group: 'pmo', title_en: 'PMO report runs', title_ar: 'تشغيلات تقارير PMO' },
];

const COLUMNS: Record<string, BiColumn[]> = {
  pmo_metrics: [
    { code: 'key', label_en: 'Metric', kind: 'text' },
    { code: 'title_en', label_en: 'Title', kind: 'text' },
    { code: 'title_ar', label_en: 'Title (Arabic)', kind: 'text' },
    { code: 'kind', label_en: 'Kind', kind: 'text' },
    { code: 'value', label_en: 'Value', kind: 'number' },
    { code: 'unit', label_en: 'Unit', kind: 'text' },
    { code: 'coverage_ratio', label_en: 'Coverage', kind: 'number' },
    { code: 'value_source', label_en: 'Value source', kind: 'text' },
    { code: 'status', label_en: 'Status', kind: 'text' },
    { code: 'as_of', label_en: 'As of', kind: 'date' },
  ],
  pmo_portfolio: [
    { code: 'site_id', label_en: 'Site id', kind: 'text' },
    { code: 'site_code', label_en: 'Site code', kind: 'text' },
    { code: 'site_name', label_en: 'Site name', kind: 'text' },
    { code: 'site_name_ar', label_en: 'Site name (Arabic)', kind: 'text' },
    { code: 'region_id', label_en: 'Region', kind: 'number' },
    { code: 'project_phase', label_en: 'Project phase', kind: 'text' },
    { code: 'progress_pct', label_en: 'Progress %', kind: 'number' },
    { code: 'planned_pct', label_en: 'Planned %', kind: 'number' },
    { code: 'measured', label_en: 'Measured', kind: 'number' },
  ],
  pmo_portfolio__deletes: [
    { code: 'row_key', label_en: 'Deleted site id', kind: 'text' },
    { code: 'deleted_at', label_en: 'Deleted at', kind: 'date' },
  ],
  pmo_report_runs: [
    { code: 'id', label_en: 'Run id', kind: 'text' },
    { code: 'schedule_id', label_en: 'Schedule id', kind: 'text' },
    { code: 'owner_id', label_en: 'Owner id', kind: 'text' },
    { code: 'report_key', label_en: 'Report', kind: 'text' },
    { code: 'status', label_en: 'Status', kind: 'text' },
    { code: 'started_at', label_en: 'Started at', kind: 'date' },
    { code: 'finished_at', label_en: 'Finished at', kind: 'date' },
    { code: 'error', label_en: 'Error', kind: 'text' },
  ],
};

/**
 * The PMO datasets of the BI feed (contract 0.15.9649, migration 9649): the metrics dictionary with one value per metric,
 * the portfolio aggregation as one row per site, and the scheduled report runs. The feed gate already ran before this
 * source is read, so the rows are the caller's own: the region and the row security of the caller apply inside every
 * function, and a scheduled run only ever shows its own owner's runs (a System Admin sees all). The as-of of a read is
 * the `to` date, or today.
 */
@Injectable()
export class PmoBiSource implements BiDatasetSource {
  constructor(private readonly db: DbService) {}

  async list(): Promise<BiDatasetInfo[]> {
    return DATASETS;
  }

  async describe(_auth: AuthContext, key: string): Promise<BiColumn[] | null> {
    return COLUMNS[key] ?? null;
  }

  /** The OData allowlist seam (pmo_odata_allowed): listed in odata.datasets once #3849 merges, served under the feed gate until then. */
  async allowed(_auth: AuthContext, key: string): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT pmo_odata_allowed(${key}::text) AS ok`);
    return rows[0]?.ok === true;
  }

  async read(_auth: AuthContext, key: string, params: BiReadParams): Promise<BiDatasetRead | null> {
    const region = params.region_id ?? null;
    const asOf = params.to ?? new Date().toISOString().slice(0, 10);
    if (key === 'pmo_metrics') {
      const dict = await this.one<{ items: { key: string; title_en: string; title_ar: string; kind: string; unit: string; active: boolean }[]; stored_items?: { key: string; title_en: string; title_ar: string; kind: string; unit: string; active: boolean }[] }>(
        Prisma.sql`SELECT pmo_metrics_json() AS r`,
      );
      const rows: Record<string, unknown>[] = [];
      // one value door for live-computable and stored-value metrics alike; the source is named per row
      for (const m of [...dict.items, ...(dict.stored_items ?? [])].filter((i) => i.active !== false)) {
        const v = await this.one<{ key: string; kind: string; value: number | null; unit: string; coverage_ratio: number | null; as_of: string; value_source: string; status: string }>(
          Prisma.sql`SELECT pmo_metric_value_unified(${m.key}::text, ${region}::int, ${asOf}::date) AS r`,
        );
        rows.push({ key: v.key, title_en: m.title_en, title_ar: m.title_ar, kind: v.kind, value: v.value, unit: v.unit, coverage_ratio: v.coverage_ratio, value_source: v.value_source, status: v.status, as_of: v.as_of });
      }
      return { as_of: asOf, truncated: false, columns: COLUMNS.pmo_metrics as BiColumn[], rows };
    }
    if (key === 'pmo_portfolio') {
      const pf = await this.one<{ sites: { site_id: string; site_code: string; site_name: string; site_name_ar: string | null; region_id: number; project_phase: string | null; progress_pct: number | null; planned_pct: number | null; measured: boolean }[]; as_of: string; site_count: number; truncated?: boolean }>(
        Prisma.sql`SELECT pmo_reports_portfolio_json(${region}::int, ${asOf}::date) AS r`,
      );
      return {
        as_of: pf.as_of, truncated: pf.truncated ?? pf.site_count > pf.sites.length, columns: COLUMNS.pmo_portfolio as BiColumn[],
        rows: pf.sites.map((s) => ({ site_id: s.site_id, site_code: s.site_code, site_name: s.site_name, site_name_ar: s.site_name_ar, region_id: s.region_id, project_phase: s.project_phase, progress_pct: s.progress_pct, planned_pct: s.planned_pct, measured: s.measured ? 1 : 0 })),
      };
    }
    if (key === 'pmo_portfolio__deletes') {
      // bi_tombstones_read is SECURITY INVOKER on purpose: the caller's region RLS decides which deletions show.
      const rows = await this.db.tx.$queryRaw<{ row_key: string; deleted_at: Date }[]>(
        Prisma.sql`SELECT row_key, deleted_at FROM bi_tombstones_read('pmo_portfolio'::text, ${params.since ?? null}::timestamptz)`);
      const now = new Date().toISOString();
      return {
        as_of: now, truncated: false, columns: COLUMNS.pmo_portfolio__deletes as BiColumn[],
        rows: rows.map((r) => ({ row_key: r.row_key, deleted_at: r.deleted_at instanceof Date ? r.deleted_at.toISOString() : String(r.deleted_at) })),
      };
    }
    if (key === 'pmo_report_runs') {
      const runs = await this.one<{ items: { id: string; schedule_id: string | null; owner_id: string; report_key: string; status: string; started_at: string; finished_at: string | null; error: string | null }[]; total_count?: number; truncated?: boolean }>(
        Prisma.sql`SELECT pmo_report_runs_json() AS r`,
      );
      return {
        as_of: asOf, truncated: runs.truncated ?? (runs.total_count ?? runs.items.length) > runs.items.length, columns: COLUMNS.pmo_report_runs as BiColumn[],
        rows: runs.items.map((r) => ({ id: r.id, schedule_id: r.schedule_id, owner_id: r.owner_id, report_key: r.report_key, status: r.status, started_at: r.started_at, finished_at: r.finished_at, error: r.error })),
      };
    }
    return null;
  }

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT pmo_bi_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmo_bi_call`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmo_bi_call`;
      throw p;
    }
  }
}
