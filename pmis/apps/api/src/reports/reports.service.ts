import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { CompanyScoreService } from '../contractors/company-score.service';
import { RegistersService } from '../registers/registers.service';
import { REPORT_GROUPS, REPORTS, reportByKey, sourceKindOf, type ReportBy, type ReportDef } from './report-catalogue';
import { joinRuns, joinSchema } from './report-join';
import { ADVANCED_DEFAULTS, applyCalculatedFields, applyLayout, cacheKey, calculatedFieldProblem, calculatedFieldsSchema, reportLayoutSchema, runQuality, type AdvancedSettings, type RunQuality } from './report-advanced.rules';

/** One report run reads at most this many rows (the row limit of Settings > Reports caps it lower in step 5). */
export const MAX_ROWS = 5000;
const PAGE = 200;

const catalogueBody = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  register: z.string().trim().min(1).max(60),
  group: z.enum(['projects', 'procurement', 'quality', 'risk', 'warehouse', 'finance', 'equipment']),
  title_en: z.string().trim().min(1).max(120),
  title_ar: z.string().trim().max(120).default(''),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).default('state'),
  default_view: z.enum(['table', 'grouped', 'chart', 'cards']).default('table'),
  enabled: z.boolean().default(false),
  sort_order: z.number().int().min(0).max(10000).default(100),
  reason: z.string().trim().min(3).max(1000),
}).strict();
export interface CatalogueEntry { key: string; register: string; group: ReportDef['group']; title_en: string; title_ar: string; group_by: ReportBy; default_view: ReportDef['default_view']; enabled: boolean; sort_order: number }

const runBody = z.object({
  region_id: z.number().int().min(1).max(99).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  company_id: z.string().uuid().optional(),
  group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
  join: joinSchema.optional(),
  // 11710: visual-builder calculated fields (allow-listed tree, no free text)
  // and the one saved layout applied to screen, print, export and schedule.
  calculated_fields: calculatedFieldsSchema.optional(),
  layout: reportLayoutSchema.optional(),
  // 8422/8426: the definition version this run is pinned to (null = follow
  // the approved version); it is part of the cache key, so a new version
  // never serves a snapshot of the old definition.
  definition_version: z.number().int().min(1).max(100000).optional(),
  use_cache: z.boolean().optional(),
}).strict();

type Col = { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date' };
type Item = Record<string, unknown>;
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live' | 'cached';
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportBy };
  columns: Col[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  warnings?: string[];
  layout: ReturnType<typeof import('./report-advanced.rules').layoutDescriptor>;
  consistency: { screen: string; print: string; pdf: string; xlsx: string; csv: string; export: string; schedule: string };
  definition_version?: number | null;
  cache?: { hit: boolean; key: string; expires_at: string | null; budget_exceeded: boolean };
  quality?: RunQuality;
}

const BUILT_IN: Col[] = [
  { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
  { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
  { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
  { code: 'created_at', label_en: 'Created', label_ar: 'تاريخ الإنشاء', kind: 'date' },
];

/**
 * Ready reports (Report Center). A run reads the register through RegistersService.listRecords, so the caller's view grant, regions and row rules are the
 * register screen's own: a report never shows more than the screen. Grouping, totals and the chart series are computed here from the rows read; the result is stamped
 * with the time it was read (as of) so a figure can be traced. The ranking is not a register read: it asks the K5 scoring engine for the same numbers as the
 * Companies ranking. A join reads a second ready report the same way and matches rows in memory; nothing is joined in the database.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly registers: RegistersService, private readonly score: CompanyScoreService) {}

  /** The ready reports the caller may run: the register must be one the caller can view in at least one region. */
  async library(): Promise<{ groups: { key: string; label_en: string; label_ar: string }[]; items: (Omit<ReportDef, 'register' | 'source'> & { definition_kind: 'ready'; source_kind: string })[] }> {
    const items: (Omit<ReportDef, 'register' | 'source'> & { definition_kind: 'ready'; source_kind: string })[] = [];
    const modules = await this.moduleOf(REPORTS.filter((r) => !r.source).map((r) => r.register));
    const pmoReady = await this.pmoEngineReady();
    for (const r of REPORTS) {
      if (r.source === 'pmo_metrics' && !pmoReady) continue;
      const mod = r.source === 'company_score' ? 'contractors' : r.source ? 'dashboard' : modules.get(r.register);
      if (!mod) continue;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      const { register: _register, source: _source, ...pub } = r;
      void _register; void _source;
      items.push({ ...pub, definition_kind: 'ready', source_kind: sourceKindOf(r) });
    }
    for (const e of await this.catalogueEntries()) {
      if (!e.enabled || reportByKey(e.key)) continue;
      const mod = (await this.moduleOf([e.register])).get(e.register);
      if (!mod) continue;
      const regs = await this.access.regions(mod, 'view');
      if (regs !== null && regs.length === 0) continue;
      const { register: _r, enabled: _e, sort_order: _s, ...pub } = e;
      void _r; void _e; void _s;
      items.push({ ...pub, definition_kind: 'ready', source_kind: 'register' });
    }
    const groups = Object.entries(REPORT_GROUPS).map(([key, [label_en, label_ar]]) => ({ key, label_en, label_ar }));
    return { groups, items };
  }

  async run(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const started = Date.now();
    const cfg = await this.advancedCfg();
    const body = (raw ?? {}) as Record<string, unknown>;
    const version = typeof body.definition_version === 'number' ? body.definition_version : null;
    // 8426 cache/materialization: off by default; the key holds the
    // definition version, the parameters and the caller's own scope, so a
    // snapshot is never served across permissions or definitions.
    const keyHash = cfg.cache_enabled && body.use_cache !== false
      ? cacheKey({ reportKey: key, actorId: auth.user.id, definitionVersion: version, params: body })
      : null;
    try {
      if (keyHash) {
        const hit = await this.cacheGet(keyHash);
        if (hit) {
          const ms = Date.now() - started;
          await this.recordTelemetry(key, ms, hit.rows.length, hit.truncated, 'ok', true, ms > cfg.query_budget_ms);
          return hit;
        }
      }
      const out = await this.runInner(auth, key, raw);
      const ms = Date.now() - started;
      const budgetExceeded = ms > cfg.query_budget_ms;
      out.definition_version = version;
      out.cache = { hit: false, key: keyHash ?? '', expires_at: null, budget_exceeded: budgetExceeded };
      if (cfg.quality_enabled) {
        out.quality = runQuality(out, cfg, await this.qualityBaseline(key));
        await this.recordQuality(key, out.quality);
      }
      if (keyHash && out.rows.length <= cfg.cache_max_rows) {
        out.cache.expires_at = await this.cachePut(keyHash, key, version, out, cfg.cache_ttl_seconds);
      }
      await this.recordTelemetry(key, ms, out.rows.length, out.truncated, 'ok', false, budgetExceeded);
      return out;
    } catch (e) {
      await this.recordTelemetry(key, Date.now() - started, 0, false, 'failed', false, false);
      if (cfg.quality_enabled) {
        await this.recordQuality(key, {
          score: 0, alerts: ['definition_error'], row_count: 0, baseline_rows: null,
          null_columns: [], empty: true, stale: false,
        });
      }
      throw e;
    }
  }

  /** A materialized snapshot for this exact key, or null. Never breaks a run. */
  private async cacheGet(keyHash: string): Promise<ReportRun | null> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: (ReportRun & { cache_expires_at: string }) | null }[]>(
        Prisma.sql`SELECT report_cache_get(${keyHash}::text) AS r`);
      const hit = rows[0]?.r;
      if (!hit) return null;
      const { cache_expires_at, ...run } = hit;
      return {
        ...run, freshness: 'cached',
        cache: { hit: true, key: keyHash, expires_at: cache_expires_at, budget_exceeded: false },
      } as ReportRun;
    } catch { return null; }
  }

  private async cachePut(keyHash: string, key: string, version: number | null, out: ReportRun, ttlSeconds: number): Promise<string | null> {
    try {
      const snapshot = { ...out, cache: undefined, quality: undefined };
      const rows = await this.db.tx.$queryRaw<{ r: { expires_at: string } }[]>(
        Prisma.sql`SELECT report_cache_put(${keyHash}::text, ${key}::text, ${version}::int, ${JSON.stringify(snapshot)}::jsonb, ${ttlSeconds}::int) AS r`);
      return rows[0]?.r.expires_at ?? null;
    } catch { return null; }
  }

  /** Recent average row count of this report: the anomaly baseline (8425). */
  private async qualityBaseline(key: string): Promise<number | null> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: number | null }[]>(
        Prisma.sql`SELECT report_quality_baseline(${key}::text) AS r`);
      return rows[0]?.r ?? null;
    } catch { return null; }
  }

  /** Keep the run quality as history and alert the owner once a day (8425). Never breaks a run. */
  private async recordQuality(key: string, quality: RunQuality): Promise<void> {
    try {
      await this.db.tx.$executeRaw(Prisma.sql`
        SELECT report_quality_record(${key}::text, ${quality.score}::int, ${JSON.stringify(quality.alerts)}::jsonb,
          ${quality.row_count}::int, ${quality.baseline_rows}::int, ${JSON.stringify(quality.null_columns)}::jsonb)`);
    } catch { /* quality monitoring never breaks a report run */ }
  }

  /** Advanced settings (11710); defaults stand until the migration has landed. */
  async advancedCfg(): Promise<AdvancedSettings> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: AdvancedSettings }[]>(Prisma.sql`SELECT reports_advanced_state() AS r`);
      return { ...ADVANCED_DEFAULTS, ...rows[0]!.r };
    } catch { return ADVANCED_DEFAULTS; }
  }

  /** Performance telemetry: counts and durations only, never row values; never breaks a run. */
  private async recordTelemetry(key: string, ms: number, rows: number, truncated: boolean, status: 'ok' | 'failed', cacheHit = false, budgetExceeded = false): Promise<void> {
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT report_run_telemetry_record(${key}::text, ${ms}::int, ${rows}::int, ${truncated}::boolean, ${status}::text, ${cacheHit}::boolean, ${budgetExceeded}::boolean)`);
    } catch { /* analytics never break a report run */ }
  }

  private async runInner(auth: AuthContext, key: string, raw: unknown): Promise<ReportRun> {
    const entry = reportByKey(key) ? undefined : (await this.catalogueEntries()).find((e) => e.key === key && e.enabled);
    const def: ReportDef | undefined = reportByKey(key) ?? (entry ? { key: entry.key, register: entry.register, group: entry.group, title_en: entry.title_en, title_ar: entry.title_ar, group_by: entry.group_by, default_view: entry.default_view } : undefined);
    if (!def) throw problems.notFound();
    const p = parse(runBody, raw ?? {});
    const by: ReportBy = p.group_by ?? def.group_by;
    let base: ReportRun;
    if (def.source) {
      if (p.join) throw problems.validation([{ path: '/join', code: 'invalid', message: 'This report cannot be joined.' }]);
      if (def.source === 'company_score') base = await this.rankingRun(auth, def, by);
      else if (def.source === 'sites') base = await this.sitesRun(def, p, by);
      else base = await this.pmoMetricsRun(def, p, by);
    } else {
      base = await this.runBase(auth, key, p, by);
      if (p.join) base = await this.joinRun(auth, key, base, p);
    }
    // 11710: calculated fields and the saved layout are applied once, here, so
    // the screen, the print sheet, the CSV export and a schedule payload all
    // carry the same columns and the same layout descriptor.
    const cfg = await this.advancedCfg();
    const fields = p.calculated_fields ?? [];
    if (fields.length) {
      if (!cfg.calculated_enabled) {
        throw problems.validation([{ path: '/calculated_fields', code: 'disabled', message: 'Calculated fields are off in Settings > Reports > Advanced.' }]);
      }
      const problem = calculatedFieldProblem(fields, base.columns, cfg.max_calculated_fields);
      if (problem) throw problems.validation([{ path: '/calculated_fields', code: 'invalid', message: problem }]);
      base = applyCalculatedFields(base, fields) as ReportRun;
    }
    if (p.layout && !cfg.layout_consistency_enabled) {
      throw problems.validation([{ path: '/layout', code: 'disabled', message: 'Saved layouts are off in Settings > Reports > Advanced.' }]);
    }
    return applyLayout(base, p.layout, fields) as ReportRun;
  }

  /** Join: the right source is read like any report, under the caller's own access, with the same region and period; then rows are matched in memory. */
  private async joinRun(auth: AuthContext, key: string, left: ReportRun, p: z.infer<typeof runBody>): Promise<ReportRun> {
    const j = p.join!;
    const rd = reportByKey(j.source);
    if (!rd || rd.source || j.source === key) throw problems.validation([{ path: '/join/source', code: 'invalid', message: 'Pick another report that reads a register (not the ranking, not this report).' }]);
    const right = await this.runBase(auth, j.source, { ...(p.region_id !== undefined ? { region_id: p.region_id } : {}), ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) }, rd.group_by);
    const out = joinRuns(left, right, j, MAX_ROWS);
    if (!out) throw problems.validation([{ path: '/join', code: 'invalid', message: 'A key column is not in its source.' }]);
    return out;
  }

  private async runBase(auth: AuthContext, key: string, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const def = reportByKey(key)!;
    const columns = await this.columnsOf(def.register);
    const rows: Item[] = [];
    let truncated = false;
    let cursor: string | null = null;
    const q: Record<string, unknown> = { limit: String(PAGE) };
    if (p.region_id !== undefined) q.region_id = String(p.region_id);
    for (;;) {
      const page: { items: unknown[]; page: { next_cursor: string | null } } = await this.registers.listRecords(auth, def.register, { ...q, ...(cursor ? { cursor } : {}) });
      for (const it of page.items as Item[]) {
        const created = it.created_at instanceof Date ? it.created_at.toISOString() : String(it.created_at ?? '');
        const day = created.slice(0, 10);
        if (p.from && day && day < p.from) continue;
        if (p.to && day && day > p.to) continue;
        if (it.state === 'voided') continue;
        if (rows.length >= MAX_ROWS) { truncated = true; break; }
        rows.push(this.flat(it, created, columns));
      }
      cursor = page.page.next_cursor;
      if (!cursor || truncated) break;
    }
    const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
    const groups = new Map<string, { key: string; label: string; count: number; sums: Record<string, number> }>();
    const totals = { count: rows.length, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
    for (const r of rows) {
      const gk = String(r[by] ?? '');
      const g = groups.get(gk) ?? { key: gk, label: gk || '-', count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
      g.count++;
      for (const c of numeric) {
        const v = Number(r[c]);
        if (Number.isFinite(v) && r[c] !== null && r[c] !== '') { g.sums[c] = (g.sums[c] ?? 0) + v; totals.sums[c] = (totals.sums[c] ?? 0) + v; }
      }
      groups.set(gk, g);
    }
    const list = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live',
      params: { region_id: p.region_id ?? null, from: p.from ?? null, to: p.to ?? null, company_id: p.company_id ?? null, group_by: by },
      columns, rows, truncated, groups: list, totals,
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
      layout: undefined as never, consistency: undefined as never,
    };
  }


  /** True once the PMO metrics engine (metrics dictionary, PMO-09) has landed; until then the PMO report is not offered. */
  private async pmoEngineReady(): Promise<boolean> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>`
      SELECT (to_regprocedure('public.pmo_metrics_json()') IS NOT NULL
        AND to_regprocedure('public.pmo_metric_value(text,integer,date)') IS NOT NULL) AS ok`;
    return r[0]?.ok === true;
  }

  private finish(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy, columns: Col[], rows: Item[], truncated: boolean): ReportRun {
    const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
    const groups = new Map<string, { key: string; label: string; count: number; sums: Record<string, number> }>();
    const totals = { count: rows.length, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
    for (const r of rows) {
      const gk = String(r[by] ?? '');
      const g = groups.get(gk) ?? { key: gk, label: gk || '-', count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
      g.count++;
      for (const c of numeric) {
        const v = Number(r[c]);
        if (Number.isFinite(v) && r[c] !== null && r[c] !== '') { g.sums[c] = (g.sums[c] ?? 0) + v; totals.sums[c] = (totals.sums[c] ?? 0) + v; }
      }
      groups.set(gk, g);
    }
    const list = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: new Date().toISOString(), freshness: 'live',
      params: { region_id: p.region_id ?? null, from: p.from ?? null, to: p.to ?? null, company_id: p.company_id ?? null, group_by: by },
      columns, rows, truncated, groups: list, totals,
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
      layout: undefined as never, consistency: undefined as never,
    };
  }

  /**
   * The site portfolio: the PMIS layer itself (projects and sites), one row per site the caller may see on the
   * dashboard (dashboard view right and its regions), with the site's phase, type, batch and overall status.
   */
  private async sitesRun(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    const regions = await this.access.requireRegions('dashboard', 'view');
    const columns: Col[] = [
      { code: 'site_code', label_en: 'Site ID', label_ar: 'رقم الموقع', kind: 'text' },
      { code: 'name', label_en: 'Site', label_ar: 'الموقع', kind: 'text' },
      { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
      { code: 'state', label_en: 'Status', label_ar: 'الحالة', kind: 'text' },
      { code: 'project_phase', label_en: 'Project phase', label_ar: 'مرحلة المشروع', kind: 'text' },
      { code: 'site_type', label_en: 'Site type', label_ar: 'نوع الموقع', kind: 'text' },
      { code: 'delivery_batch', label_en: 'Delivery batch', label_ar: 'دفعة التسليم', kind: 'text' },
      { code: 'created_at', label_en: 'Updated', label_ar: 'آخر تحديث', kind: 'date' },
    ];
    const rows = await this.db.tx.$queryRaw<Item[]>(Prisma.sql`
      SELECT s.site_code, s.name, s.region_id::text AS region, s.overall_status::text AS state,
        s.project_phase, s.site_type, s.delivery_batch, s.updated_at::text AS created_at
      FROM sites s
      WHERE ${regions === null ? Prisma.sql`true` : Prisma.sql`s.region_id = ANY(${regions}::int[])`}
        AND (${p.region_id ?? null}::int IS NULL OR s.region_id = ${p.region_id ?? null}::int)
        AND (${p.from ?? null}::date IS NULL OR s.updated_at::date >= ${p.from ?? null}::date)
        AND (${p.to ?? null}::date IS NULL OR s.updated_at::date <= ${p.to ?? null}::date)
      ORDER BY s.region_id, s.site_code LIMIT ${MAX_ROWS + 1}`);
    return this.finish(def, p, by, columns, rows.slice(0, MAX_ROWS), rows.length > MAX_ROWS);
  }

  /**
   * The PMO metrics: the Report Center is the PMO Intelligence Center surface, and it consumes the one metrics
   * engine (the metrics dictionary of PMO-09) — every figure here is pmo_metric_value, the same value, formula,
   * inputs and coverage the PMO dashboard and OData datasets report. The dictionary is the single source: no
   * metric is defined or computed in the Report Center. Offered only once the engine has landed.
   */
  private async pmoMetricsRun(def: ReportDef, p: z.infer<typeof runBody>, by: ReportBy): Promise<ReportRun> {
    await this.access.requireRegions('dashboard', 'view');
    if (!(await this.pmoEngineReady())) {
      throw problems.validation([{ path: '/key', code: 'invalid', message: 'The PMO metrics engine is not installed yet.' }]);
    }
    const dict = await this.db.tx.$queryRaw<{ r: { items?: Item[] } }[]>`SELECT pmo_metrics_json() AS r`;
    const items = (dict[0]?.r.items ?? []).filter((i) => i.active !== false);
    const columns: Col[] = [
      { code: 'metric', label_en: 'Metric', label_ar: 'المقياس', kind: 'text' },
      { code: 'name', label_en: 'Title', label_ar: 'العنوان', kind: 'text' },
      { code: 'state', label_en: 'Source', label_ar: 'المصدر', kind: 'text' },
      { code: 'kind', label_en: 'Kind', label_ar: 'النوع', kind: 'text' },
      { code: 'value', label_en: 'Value', label_ar: 'القيمة', kind: 'number' },
      { code: 'unit', label_en: 'Unit', label_ar: 'الوحدة', kind: 'text' },
      { code: 'coverage', label_en: 'Coverage', label_ar: 'التغطية', kind: 'text' },
      { code: 'formula', label_en: 'Formula', label_ar: 'المعادلة', kind: 'text' },
    ];
    const rows: Item[] = [];
    for (const i of items.slice(0, MAX_ROWS)) {
      const v = await this.db.tx.$queryRaw<{ r: Item }[]>(Prisma.sql`
        SELECT pmo_metric_value(${String(i.key)}::text, ${p.region_id ?? null}::int, coalesce(${p.to ?? null}::date, current_date)) AS r`);
      const val = (v[0]?.r ?? {}) as Item;
      rows.push({
        metric: i.key, name: i.title_en ?? i.key, state: i.source ?? '', kind: i.kind ?? '',
        value: val.value ?? val.count ?? null, unit: i.unit ?? '',
        coverage: val.coverage_ratio ?? val.coverage ?? '', formula: i.formula ?? '',
      });
    }
    return this.finish(def, p, by, columns, rows, items.length > rows.length);
  }

  /**
   * The contractor and company ranking: the first ready report. It reads the scoring engine of K5 (the same numbers as the Companies ranking and the
   * dashboard scorecard), best total first. Nothing is typed here: every figure is computed on read, so the as-of stamp is the time of the read. Needs the
   * contractors view. The band is the grouping, and its edges are read from the one thresholds store
   * (rag.thresholds, context contractor_ranking, Settings > RAG thresholds) when that context is enabled;
   * the catalogue defaults of that context (Strong from 80, Fair from 60) stand until then. No band edge
   * is hardcoded as a private rule here.
   */
  private async rankingRun(auth: AuthContext, def: ReportDef, by: ReportBy): Promise<ReportRun> {
    const r = await this.score.ranking(auth);
    const rag = await this.db.tx.$queryRaw<{ v: Record<string, unknown> | null }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'rag.thresholds'`);
    const ctx = ((rag[0]?.v ?? {}) as Record<string, unknown>).contractor_ranking as { enabled?: boolean; green?: number; amber?: number } | undefined;
    const green = ctx?.enabled && typeof ctx.green === 'number' && typeof ctx.amber === 'number' && ctx.green > ctx.amber ? ctx.green : 80;
    const amber = ctx?.enabled && typeof ctx.green === 'number' && typeof ctx.amber === 'number' && ctx.green > ctx.amber ? ctx.amber : 60;
    const band = (t: number | null) => (t === null ? 'No data' : t >= green ? `Strong ${green} to 100` : t >= amber ? `Fair ${amber} to ${green - 1}` : `Weak 0 to ${amber - 1}`);
    const FACTOR_LABELS: Record<string, [string, string]> = {
      schedule: ['Schedule', 'الجدول الزمني'], quality: ['Quality', 'الجودة'], snags: ['Snags', 'الملاحظات'], delays: ['Delays', 'التأخير'],
      cost_of_delay: ['Cost of delay', 'كلفة التأخير'], completed_work: ['Completed work', 'الأعمال المنجزة'], compliance: ['Compliance', 'الالتزام'], responsiveness: ['Responsiveness', 'سرعة الاستجابة'],
    };
    const columns: Col[] = [
      { code: 'rank', label_en: 'Rank', label_ar: 'الترتيب', kind: 'text' },
      { code: 'name', label_en: 'Company', label_ar: 'الشركة', kind: 'text' },
      { code: 'total', label_en: 'Score', label_ar: 'التقييم', kind: 'text' },
      { code: 'state', label_en: 'Band', label_ar: 'الفئة', kind: 'text' },
      ...Object.keys(FACTOR_LABELS).map((f) => ({ code: f, label_en: `${FACTOR_LABELS[f]![0]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, label_ar: `${FACTOR_LABELS[f]![1]} (${(r.weights as Record<string, number>)[f] ?? 0}%)`, kind: 'text' as const })),
      { code: 'adjustment', label_en: 'Manual adjustment', label_ar: 'التعديل اليدوي', kind: 'text' },
    ];
    const rows: Item[] = r.items.slice(0, MAX_ROWS).map((s, i) => {
      const row: Item = { rank: s.total === null ? '' : String(i + 1), name: s.name, total: s.total === null ? '' : String(s.total), state: band(s.total), adjustment: s.adjustment ? `${s.adjustment.points > 0 ? '+' : ''}${s.adjustment.points}` : '' };
      for (const f of s.factors) row[f.factor] = f.value === null ? '' : String(f.value);
      return row;
    });
    const groups = new Map<string, number>();
    for (const x of rows) groups.set(String(x.state), (groups.get(String(x.state)) ?? 0) + 1);
    const list = [...groups.entries()].map(([k, n]) => ({ key: k, label: k, count: n, sums: {} as Record<string, number> })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      key: def.key, title_en: def.title_en, title_ar: def.title_ar, as_of: r.as_of, freshness: 'live',
      params: { region_id: null, from: null, to: null, company_id: null, group_by: by },
      columns, rows, truncated: r.items.length > rows.length, groups: list, totals: { count: rows.length, sums: {} },
      chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
      layout: undefined as never, consistency: undefined as never,
    };
  }

  /** Built-in columns, then the register's list columns (active, shown in the list), numbers marked so they total. */
  private async columnsOf(register: string): Promise<Col[]> {
    const rf = await this.db.tx.$queryRaw<{ code: string; label_en: string; label_ar: string | null; field_type: string }[]>(Prisma.sql`
      SELECT code, label_en, label_ar, field_type FROM register_fields
      WHERE register_key = ${register} AND is_active AND in_list AND NOT derived ORDER BY sort_order, code LIMIT 12`);
    const extra = rf.map((f): Col => ({
      code: f.code, label_en: f.label_en, label_ar: f.label_ar ?? f.label_en,
      kind: f.field_type === 'number' ? 'number' : f.field_type === 'date' ? 'date' : 'text',
    }));
    const seen = new Set(BUILT_IN.map((c) => c.code));
    return [...BUILT_IN, ...extra.filter((c) => !seen.has(c.code))];
  }

  private flat(it: Item, created: string, columns: Col[]): Record<string, unknown> {
    const data = (it.data ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      if (c.code === 'site_code') out[c.code] = it.site_code ?? null;
      else if (c.code === 'region') out[c.code] = it.region_id ?? null;
      else if (c.code === 'state') out[c.code] = it.state ?? null;
      else if (c.code === 'created_at') out[c.code] = created;
      else out[c.code] = data[c.code] ?? null;
    }
    out.record_type = it.record_type ?? null;
    out.id = it.id ?? it.entity_id ?? null;
    return out;
  }

  private async moduleOf(keys: string[]): Promise<Map<string, string>> {
    const rows = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>(Prisma.sql`
      SELECT register_key, module_key FROM register_definitions WHERE register_key = ANY(${keys}::text[])`);
    return new Map(rows.map((r) => [r.register_key, r.module_key]));
  }

  /** Admin catalogue (11010): entries over the same report_key, off by default. */
  async catalogueEntries(): Promise<CatalogueEntry[]> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: { items: CatalogueEntry[] } }[]>(Prisma.sql`SELECT report_catalogue_list() AS r`);
      return rows[0]?.r.items ?? [];
    } catch { return []; }
  }
  async catalogueList() { return { items: await this.catalogueEntries() }; }
  async catalogueSave(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const { reason, ...item } = parse(catalogueBody, raw);
    if (reportByKey(item.key)) throw problems.validation([{ path: '/key', code: 'invalid', message: 'That key is a built-in report.' }]);
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT admin_save_report_catalogue_entry(${JSON.stringify(item)}::jsonb, ${reason}::text) AS r`);
    return rows[0]!.r;
  }
  async catalogueRemove(auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw ?? {});
    await this.db.tx.$executeRaw(Prisma.sql`SELECT admin_remove_report_catalogue_entry(${key}::text, ${b.reason}::text)`);
  }
}
