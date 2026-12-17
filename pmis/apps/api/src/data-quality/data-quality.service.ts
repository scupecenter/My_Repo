import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { oneParam, Query } from '../common/query';
import { DbService } from '../db/db.service';
import { SettingsDoorService } from '../platform/settings-door.service';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';

const DQ_CHECKS = ['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'] as const;
type Check = (typeof DQ_CHECKS)[number];
/** Every check the trend series knows, including the freshness check (C5-8, migration 10521). */
const DQ_ALL_CHECKS = [...DQ_CHECKS, 'register_stale'] as const;
type TrendCheck = (typeof DQ_ALL_CHECKS)[number];
/** Site columns an admin may require (the closed list of migration 0476). Never user input in the SQL: only the list entries are used. */
const SITE_FIELDS = ['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'] as const;
/** A register key is only a-z, digits and _ (the same shape migration 10521 enforces in the setting). Never user input in the SQL. */
const REGISTER_KEY = /^[a-z][a-z0-9_]{0,79}$/;

export interface DataQualitySettingsDto {
  enabled: boolean; checks: string[]; required_site_fields: string[]; required_register_fields: string[]; max_rows: number;
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
export interface DataQualityTrendsDto {
  freshness_enabled: boolean; freshness_default_days: number; freshness_days: Record<string, number>; thresholds: Record<string, number>;
  threshold_warn_pct: number; summary_frequency: string; threshold_notify: boolean; snapshot_retention_days: number;
  pmo_register_keys: string[]; maintenance_mute_until: string | null;
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
interface DataQualityTrendPoint { date: string; count: number }
export interface DataQualityTrendSeries { check: TrendCheck; scope: string; register_key: string; points: DataQualityTrendPoint[]; delta: number | null }
export interface DataQualityAlertItem {
  id: string; check_key: string; counted_at: string; count: number; threshold: number; severity: string;
  notified: boolean; muted: boolean; scope: string; register_key: string;
}
export interface DataQualityAnomalySettingsDto {
  enabled: boolean; sensitivity: Record<string, number>; default_sensitivity: number; notify: boolean;
  maintenance_until: string | null; min_history_days: number; baseline_days: number;
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
export interface DataQualityAnomaly {
  id: string; check_key: string; detected_at: string; count: number;
  expected_low: number | null; expected_high: number | null; mean: number | null; stddev: number | null; z: number | null;
  kind: string; severity: string; status: string; scope: string; register_key: string; notified: boolean;
}
interface Row { [k: string]: unknown }
export interface DataQualityCheckResult { check: Check | 'register_stale'; count: number; truncated: boolean; rows: Row[] }

const putBody = z.object({
  enabled: z.boolean(), checks: z.array(z.string()).max(20), required_site_fields: z.array(z.string()).max(20), required_register_fields: z.array(z.string()).max(40).optional(), max_rows: z.number().int(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const putTrendsBody = z.object({
  freshness_enabled: z.boolean(), freshness_default_days: z.number().int().min(1).max(365),
  freshness_days: z.record(z.string(), z.number().int().min(1).max(365)),
  thresholds: z.record(z.string(), z.number().positive().max(1000000)),
  threshold_warn_pct: z.number().int().min(1).max(99), summary_frequency: z.enum(['daily', 'weekly']),
  threshold_notify: z.boolean(), snapshot_retention_days: z.number().int().min(30).max(1825),
  pmo_register_keys: z.array(z.string()).max(50),
  maintenance_mute_until: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/).nullable(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const putAnomalyBody = z.object({
  enabled: z.boolean(), sensitivity: z.record(z.string(), z.number().min(0.5).max(10)), default_sensitivity: z.number().min(0.5).max(10),
  notify: z.boolean(),
  maintenance_until: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/).nullable(),
  min_history_days: z.number().int().min(7).max(90), baseline_days: z.number().int().min(7).max(180),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * Contract 0.15.538 (migration 0476, D3) + 0.15.10210 (migration 10210, DI-8) + C5-8 (migration 10521) + C5-9 (migration 10522): the read-only data quality report. It writes nothing beyond the C5-8 trend snapshots and C5-9 anomaly rows. Sites, tasks and document slots are read with the
 * regions of the caller (module sites, view); a row carries the site and the name of what is wrong, never the value of a field. The orphan check
 * (constraint names and counts only) needs a settings viewer. Each check is switched on in Settings > Data > Quality.
 * Contract 0.15.4127 (migration 4127, CP-01, with the R-3 register-completeness fields folded in): three more register checks join the same
 * engine, off until switched on (register_duplicate_number warn-only, register_dates_out_of_order, register_dangling_links through the
 * dq_register_link_fields() door), and register_required_empty (DI-8) also reads the admin-designated required_register_fields (closed list;
 * the default carries the R-3 fields). Register records are read with the caller's regions by the register visibility rule (global or region
 * visible); only the current version is checked. The shared value of a duplicate is never returned, only the record ids.
 * The one write the report makes (C5-8): after each board run it stores one idempotent snapshot row per check per day and evaluates the
 * thresholds — but only when the caller sees all regions, because a partial count must never become a global snapshot or alert.
 * C5-9 adds the anomaly scan after the checks: when the setting is on, each computed check is scanned against its rolling baseline (mean +
 * standard deviation over the daily snapshots of C5-8). A scan that flags writes one anomaly row (refreshed, never doubled) and, when notify is
 * on, one notice. Before C5-8 lands there are no snapshots, so the scan answers nothing — the door guards on the table itself.
 */
/** The caller's visible regions as a SQL scope clause for one table alias. */
function regionScope(regions: number[] | null, region: number | null, alias: string): Prisma.Sql {
  const c: Prisma.Sql[] = [];
  if (regions !== null) c.push(Prisma.sql`${Prisma.raw(alias)}.region_id = ANY(${regions}::int[])`);
  if (region !== null) c.push(Prisma.sql`${Prisma.raw(alias)}.region_id = ${region}`);
  return c.length ? Prisma.sql` AND ${Prisma.join(c, ' AND ')}` : Prisma.empty;
}

@Injectable()
export class DataQualityService extends SettingsDoorService {
  constructor(db: DbService, access: AccessService, stepUp: StepUpService) {
    super(db, access, stepUp);
  }

  getSettings(): Promise<DataQualitySettingsDto> {
    return this.state(Prisma.sql`SELECT data_quality_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataQualitySettingsDto> {
    const { reason, ...body } = this.parseBody(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = this.versionOf(ifMatch);
    await this.stepUp.require(auth);
    return this.state(Prisma.sql`SELECT admin_set_data_quality(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  getTrendsSettings(): Promise<DataQualityTrendsDto> {
    return this.trendsState(Prisma.sql`SELECT data_quality_trends_state() AS r`);
  }

  async setTrendsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataQualityTrendsDto> {
    const { reason, ...body } = this.parseBody(putTrendsBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = this.versionOf(ifMatch);
    await this.stepUp.require(auth);
    return this.trendsState(Prisma.sql`SELECT admin_set_data_quality_trends(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  getAnomalySettings(): Promise<DataQualityAnomalySettingsDto> {
    return this.anomalyState(Prisma.sql`SELECT data_quality_anomaly_state() AS r`);
  }

  async setAnomalySettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataQualityAnomalySettingsDto> {
    const { reason, ...body } = this.parseBody(putAnomalyBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = this.versionOf(ifMatch);
    await this.stepUp.require(auth);
    return this.anomalyState(Prisma.sql`SELECT admin_set_data_quality_anomaly(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  private state(sql: Prisma.Sql): Promise<DataQualitySettingsDto> {
    return this.rawR(sql, undefined as unknown as DataQualitySettingsDto);
  }

  private trendsState(sql: Prisma.Sql): Promise<DataQualityTrendsDto> {
    return this.rawR(sql, undefined as unknown as DataQualityTrendsDto);
  }

  private anomalyState(sql: Prisma.Sql): Promise<DataQualityAnomalySettingsDto> {
    return this.rawR(sql, undefined as unknown as DataQualityAnomalySettingsDto);
  }

  async report(q: Query): Promise<{ enabled: boolean; max_rows: number; checks: DataQualityCheckResult[]; anomalies: DataQualityAnomaly[] }> {
    const regions = await this.access.requireRegions('sites', 'view');
    const cfg = await this.getSettings();
    const trends = await this.getTrendsSettings();
    const asked = oneParam(q, 'check');
    if (asked !== undefined && !(DQ_ALL_CHECKS as readonly string[]).includes(asked)) {
      throw this.problems.validation([{ path: '/check', code: 'invalid', message: `check is one of ${DQ_ALL_CHECKS.join(', ')}.` }]);
    }
    const rawRegion = oneParam(q, 'region_id');
    if (rawRegion !== undefined && !/^[1-9][0-9]{0,3}$/.test(rawRegion)) throw this.problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const region = rawRegion === undefined ? null : Number(rawRegion);
    if (region !== null && regions !== null && !regions.includes(region)) throw this.problems.validation([{ path: '/region_id', code: 'invalid', message: 'Not one of your regions.' }]);
    if (!cfg.enabled) return { enabled: false, max_rows: cfg.max_rows, checks: [], anomalies: [] };
    const on = DQ_CHECKS.filter((c) => cfg.checks.includes(c) && (asked === undefined || asked === c));
    const lim = cfg.max_rows;
    const out: DataQualityCheckResult[] = [];
    for (const check of on) out.push(await this.runCheck(check, cfg, regions, region, lim));
    let perRegister: { key: string; stale: number }[] = [];
    if (trends.freshness_enabled && (asked === undefined || asked === 'register_stale')) {
      const fresh = await this.runFreshness(trends, regions, region, lim);
      out.push(fresh.result);
      perRegister = fresh.perRegister;
    }
    // C5-8: one snapshot row per check per day + threshold evaluation, only for an all-regions caller (see the class comment).
    if (regions === null) {
      for (const r of out) {
        await this.db.tx.$queryRaw`SELECT data_quality_snapshot_write(${r.check}, ${r.count}, 'general', '')`;
        await this.db.tx.$queryRaw`SELECT data_quality_threshold_check(${r.check}, ${r.count}, 'general', '')`;
      }
      for (const p of perRegister) {
        const pmo = trends.pmo_register_keys.includes(p.key);
        await this.db.tx.$queryRaw`SELECT data_quality_snapshot_write('register_stale', ${p.stale}, ${pmo ? 'pmo' : 'general'}, ${p.key})`;
        await this.db.tx.$queryRaw`SELECT data_quality_threshold_check('register_stale', ${p.stale}, ${pmo ? 'pmo' : 'general'}, ${p.key})`;
      }
    }
    // C5-9: the anomaly scan of each computed check (the door answers null before C5-8 lands, and when the setting is off).
    const anomalies: DataQualityAnomaly[] = [];
    const anCfg = await this.getAnomalySettings();
    if (anCfg.enabled) {
      for (const r of out) {
        const a = (await this.db.tx.$queryRaw<{ r: DataQualityAnomaly | null }[]>(
          Prisma.sql`SELECT data_quality_anomaly_scan(${r.check}, 'general', '') AS r`))[0]!.r;
        if (a !== null) anomalies.push(a);
      }
    }
    return { enabled: true, max_rows: lim, checks: out, anomalies };
  }

  /** The anomaly list for the board (C5-9): a settings viewer only (the door enforces it). */
  async anomalies(q: Query): Promise<{ items: DataQualityAnomaly[]; counts: Record<string, number> }> {
    const check = oneParam(q, 'check');
    if (check !== undefined && !(DQ_CHECKS as readonly string[]).includes(check) && check !== 'register_stale') {
      throw this.problems.validation([{ path: '/check', code: 'invalid', message: `check is one of ${DQ_CHECKS.join(', ')}, register_stale.` }]);
    }
    const status = oneParam(q, 'status');
    if (status !== undefined && !['open', 'acknowledged', 'muted'].includes(status)) {
      throw this.problems.validation([{ path: '/status', code: 'invalid', message: 'status is open, acknowledged or muted.' }]);
    }
    const rawLimit = oneParam(q, 'limit');
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw this.problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 200.' }]);
    const r = (await this.db.tx.$queryRaw<{ r: { items: DataQualityAnomaly[]; counts: Record<string, number> | null } }[]>(
      Prisma.sql`SELECT data_quality_anomalies_json(${check ?? null}, ${status ?? null}, ${limit}) AS r`))[0]!.r;
    return { items: r.items ?? [], counts: r.counts ?? {} };
  }

  /** Acknowledge one open anomaly (C5-9): a settings editor only, audited. */
  async acknowledgeAnomaly(auth: AuthContext, id: string): Promise<DataQualityAnomaly> {
    const uuid = this.uuidOf(id);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: DataQualityAnomaly }[]>(
      Prisma.sql`SELECT data_quality_anomaly_acknowledge(${uuid}) AS r`))[0]!.r;
  }

  /** The freshness check (C5-8): current register records not updated for X days, X per register from the trends setting. */
  private async runFreshness(trends: DataQualityTrendsDto, regions: number[] | null, region: number | null, lim: number): Promise<{ result: DataQualityCheckResult; perRegister: { key: string; stale: number }[] }> {
    // The caller's visible regions (requireRegions in report): a region-scoped caller only ever counts
    // register records inside those regions, exactly like every other check.
    const scope = (alias: string): Prisma.Sql => regionScope(regions, region, alias);
    const days = (k: string): number => (REGISTER_KEY.test(k) && trends.freshness_days[k] !== undefined ? trends.freshness_days[k]! : trends.freshness_default_days);
    // The CASE is built from validated register keys only (the setting enforces the same shape); never user input.
    const keys = Object.keys(trends.freshness_days).filter((k) => REGISTER_KEY.test(k));
    const when = keys.map((k) => `WHEN '${k}' THEN ${days(k)}`).join(' ');
    const age = Prisma.sql`CASE rr.register_key ${Prisma.raw(when)} ELSE ${trends.freshness_default_days} END`;
    const per = await this.db.tx.$queryRaw<{ register_key: string; stale: number; oldest_age: number }[]>(Prisma.sql`
      SELECT rr.register_key, count(*)::int AS stale, max(floor(extract(epoch FROM (now() - rr.updated_at)) / 86400))::int AS oldest_age
      FROM register_records rr
      WHERE rr.is_current AND rr.updated_at < now() - (${age} || ' days')::interval ${scope('rr')}
      GROUP BY rr.register_key ORDER BY rr.register_key COLLATE "C"`);
    const total = per.reduce((a, p) => a + p.stale, 0);
    const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT rr.register_key, rr.id::text AS record_id, rr.site_id::text AS site_id, rr.region_id,
        floor(extract(epoch FROM (now() - rr.updated_at)) / 86400)::int AS age_days
      FROM register_records rr
      WHERE rr.is_current AND rr.updated_at < now() - (${age} || ' days')::interval ${scope('rr')}
      ORDER BY rr.updated_at ASC LIMIT ${lim}`);
    return {
      result: { check: 'register_stale', count: total, truncated: total > rows.length, rows },
      perRegister: per.map((p) => ({ key: p.register_key, stale: p.stale })),
    };
  }

  /** The trend series of one check (C5-8): the daily snapshots, oldest first, with the day-over-day delta of the last two days. */
  async trend(q: Query): Promise<DataQualityTrendSeries> {
    await this.access.requireRegions('sites', 'view');
    const check = oneParam(q, 'check');
    if (check === undefined || !(DQ_ALL_CHECKS as readonly string[]).includes(check)) {
      throw this.problems.validation([{ path: '/check', code: 'invalid', message: `check is one of ${DQ_ALL_CHECKS.join(', ')}.` }]);
    }
    const scope = oneParam(q, 'scope') ?? 'general';
    if (scope !== 'general' && scope !== 'pmo') throw this.problems.validation([{ path: '/scope', code: 'invalid', message: 'scope is general or pmo.' }]);
    const registerKey = oneParam(q, 'register_key') ?? '';
    if (registerKey !== '' && !REGISTER_KEY.test(registerKey)) throw this.problems.validation([{ path: '/register_key', code: 'invalid', message: 'A register key.' }]);
    const date = (v: string | undefined, path: string): string | null => {
      if (v === undefined) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw this.problems.validation([{ path, code: 'invalid', message: 'A date (YYYY-MM-DD).' }]);
      return v;
    };
    const from = date(oneParam(q, 'from'), '/from');
    const to = date(oneParam(q, 'to'), '/to');
    const points = (await this.db.tx.$queryRaw<{ r: DataQualityTrendPoint[] }[]>(
      Prisma.sql`SELECT data_quality_trend_series(${check}, ${scope}, ${registerKey}, ${from}::date, ${to}::date) AS r`))[0]!.r;
    const delta = points.length >= 2 ? points[points.length - 1]!.count - points[points.length - 2]!.count : null;
    return { check: check as TrendCheck, scope, register_key: registerKey, points, delta };
  }

  async trendCsv(q: Query): Promise<string> {
    const s = await this.trend(q);
    const lines = ['check,date,count', ...s.points.map((p) => `${s.check},${p.date},${p.count}`)];
    return lines.join('\n') + '\n';
  }

  /** The threshold alerts for the board (C5-8): a settings viewer only (the door enforces it). */
  async alerts(q: Query): Promise<{ items: DataQualityAlertItem[]; counts: Record<string, number> }> {
    const check = oneParam(q, 'check');
    if (check !== undefined && !(DQ_ALL_CHECKS as readonly string[]).includes(check)) {
      throw this.problems.validation([{ path: '/check', code: 'invalid', message: `check is one of ${DQ_ALL_CHECKS.join(', ')}.` }]);
    }
    const rawLimit = oneParam(q, 'limit');
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw this.problems.validation([{ path: '/limit', code: 'invalid', message: 'limit is a whole number from 1 to 200.' }]);
    const r = (await this.db.tx.$queryRaw<{ r: { items: DataQualityAlertItem[]; counts: Record<string, number> | null } }[]>(
      Prisma.sql`SELECT data_quality_alerts_json(${check ?? null}, ${limit}) AS r`))[0]!.r;
    return { items: r.items ?? [], counts: r.counts ?? {} };
  }

  /** Retention: roll the snapshots older than 90 days up to one row per week, delete what is older than the retention (C5-8). */
  async prune(auth: AuthContext): Promise<{ deleted: number; rolled_up: number }> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    return (await this.db.tx.$queryRaw<{ r: { deleted: number; rolled_up: number } }[]>(Prisma.sql`SELECT data_quality_snapshot_prune() AS r`))[0]!.r;
  }

  private async runCheck(check: Check, cfg: DataQualitySettingsDto, regions: number[] | null, region: number | null, lim: number): Promise<DataQualityCheckResult> {
    // The caller's visible regions (requireRegions in report) limit every read below, register records included.
    const scope = (alias: string): Prisma.Sql => regionScope(regions, region, alias);
    // DI-8 (10210): register records may be global (region_id NULL): a global record is readable in every region
    // scope, so the register check keeps it instead of dropping it the way the plain scope would.
    const scopeGlobal = (alias: string): Prisma.Sql => {
      const c: Prisma.Sql[] = [];
      if (regions !== null) c.push(Prisma.sql`(${Prisma.raw(alias)}.region_id IS NULL OR ${Prisma.raw(alias)}.region_id = ANY(${regions}::int[]))`);
      if (region !== null) c.push(Prisma.sql`(${Prisma.raw(alias)}.region_id IS NULL OR ${Prisma.raw(alias)}.region_id = ${region})`);
      return c.length ? Prisma.sql` AND ${Prisma.join(c, ' AND ')}` : Prisma.empty;
    };
    const fin = (rows: (Row & { total: bigint | number })[]): DataQualityCheckResult => ({
      check, count: rows.length ? Number(rows[0]!.total) : 0, truncated: rows.length ? Number(rows[0]!.total) > rows.length : false,
      rows: rows.map((r) => { const { total: _t, ...rest } = r; void _t; return rest; }),
    });
    if (check === 'site_required_empty') {
      const fields = SITE_FIELDS.filter((f) => cfg.required_site_fields.includes(f));
      if (fields.length === 0) return fin([]);
      const empty = fields.map((f) => Prisma.sql`CASE WHEN s.${Prisma.raw(f)} IS NULL OR btrim(s.${Prisma.raw(f)}::text) = '' THEN ${f}::text END`);
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT * FROM (
          SELECT s.id::text AS site_id, s.site_code, s.name, s.region_id, array_remove(ARRAY[${Prisma.join(empty)}], NULL) AS fields
          FROM sites s WHERE s.is_active ${scope('s')}) x
        WHERE cardinality(x.fields) > 0`).then((all) => all as unknown as Row[]);
      const total = rows.length;
      return fin(rows.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
    }
    if (check === 'dates_out_of_order') {
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT s.id::text AS site_id, s.site_code, t.id::text AS task_id, t.region_id,
          CASE WHEN t.planned_start > t.planned_date THEN 'planned_start_after_planned_date' ELSE 'actual_start_after_actual_date' END AS problem,
          count(*) OVER () AS total
        FROM task_instances t JOIN sites s ON s.id = t.site_id
        WHERE s.is_active AND ((t.planned_start IS NOT NULL AND t.planned_date IS NOT NULL AND t.planned_start > t.planned_date)
                            OR (t.actual_start IS NOT NULL AND t.actual_date IS NOT NULL AND t.actual_start > t.actual_date)) ${scope('t')}
        ORDER BY s.site_code COLLATE "C", t.id LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'site_without_contractor') {
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT s.id::text AS site_id, s.site_code, s.name, s.region_id, count(*) OVER () AS total
        FROM sites s WHERE s.is_active ${scope('s')}
          AND NOT EXISTS (SELECT 1 FROM task_instances t WHERE t.site_id = s.id AND t.external_party_id IS NOT NULL)
        ORDER BY s.site_code COLLATE "C" LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'missing_photos') {
      // The D6 rule (0.15.564): the photo_rules.min_count of the type against the current, not superseded, not withdrawn image files of the slot.
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT * FROM (
          SELECT s.id::text AS site_id, s.site_code, d.code AS doc_code, d.name_en AS doc_name, sl.id::text AS slot_id, s.region_id,
            (d.photo_rules ->> 'min_count')::int AS min_count,
            (SELECT count(*)::int FROM document_files f WHERE f.slot_id = sl.id AND f.is_current AND f.superseded_by IS NULL AND f.withdrawn_at IS NULL
               AND lower(coalesce(f.mime_type, '')) LIKE 'image/%') AS photos
          FROM document_slots sl JOIN document_types d ON d.id = sl.doc_type_id JOIN sites s ON s.id = sl.site_id
          WHERE s.is_active AND d.is_active AND jsonb_typeof(d.photo_rules::jsonb) = 'object' AND (d.photo_rules ->> 'min_count') ~ '^[1-9][0-9]{0,5}$' ${scope('sl')}) x
        WHERE x.photos < x.min_count`).then((all) => all as unknown as Row[]);
      const total = rows.length;
      return fin(rows.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
    }
    if (check === 'register_required_empty') {
      // DI-8 (10210, R5-22/R5-25): current records in an open state with a required field missing. The blank test is the
      // V4 submission rule exactly (missing key, or JSON null; an empty string counts as present). Rows carry the field
      // codes only, never values. Per-register scans over the (register_key, region_id, state) index and the GIN (data)
      // index, capped by max_rows. Generic over all registers, so the risk, benefit and contract registers are covered
      // the moment their register_fields rows exist (P5-4, first half).
      const rf = cfg.required_register_fields ?? [];
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT *, count(*) OVER () AS total FROM (
          SELECT r.id::text AS record_id, r.entity_id::text AS entity_id, r.register_key, r.site_id::text AS site_id,
            s.site_code, r.region_id, r.state, r.version_no,
            (SELECT coalesce(jsonb_agg(f.code ORDER BY f.code), '[]'::jsonb)
             FROM register_fields f
             WHERE f.register_key = r.register_key AND f.is_active AND NOT f.derived
               AND ((f.required AND (NOT (r.data ? f.code) OR jsonb_typeof(r.data -> f.code) = 'null'))
                 OR ((r.register_key || '.' || f.code) = ANY(${rf}::text[]) AND coalesce(btrim(r.data ->> f.code), '') = ''))) AS fields
          FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
          WHERE r.is_current AND r.state IN ('in_review', 'in_approval', 'approved') ${scopeGlobal('r')}) x
        WHERE jsonb_array_length(x.fields) > 0
        ORDER BY x.register_key COLLATE "C", x.record_id LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'intake_waiting') {
      // DI-8 (10210, R5-24): one row per kind with names waiting in the review queue: the pending and conflict counts
      // and the age of the oldest waiting name (a date, not a count only). The queue itself is global (templates edit
      // for all regions), so no region scope applies here; the report's sites-view gate still applies.
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT kind, pending, conflict, oldest_waiting_at,
          CASE WHEN oldest_waiting_at IS NULL THEN NULL ELSE (CURRENT_DATE - oldest_waiting_at::date) END AS age_days,
          count(*) OVER () AS total
        FROM (
          SELECT kind,
            count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE status = 'conflict')::int AS conflict,
            min(created_at) FILTER (WHERE status = 'pending') AS oldest_waiting_at
          FROM intake_staged GROUP BY kind) x
        WHERE pending > 0 OR conflict > 0
        ORDER BY kind COLLATE "C" LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'pmo_data_freshness') {
      // DI-8 (10210, P5-4): PMO-data freshness from pmo_data_freshness_rows() — approved baselines older than 90 days,
      // and sites whose latest approved baseline has no cost match or a match older than 30 days (the EVM data age).
      // The function answers no rows until the PMO tables land (bundle J-3); baselines carry no region.
      const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`SELECT * FROM pmo_data_freshness_rows() ORDER BY age_days DESC`);
      const total = rows.length;
      return fin(rows.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
    }
    if (check === 'register_duplicate_number') {
      // CP-01 (warn-only, E-09): one number value on two or more current records of a register. The value itself is never returned.
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        WITH nf AS (
          SELECT f.register_key, f.code FROM register_fields f
          WHERE f.is_active AND f.field_type = 'text' AND (f.code LIKE '%\_no' OR f.code IN ('code', 'number'))
        ), vals AS (
          SELECT r.register_key, n.code, r.data ->> n.code AS v, r.entity_id::text AS entity_id, r.region_id
          FROM register_records r JOIN nf n ON n.register_key = r.register_key
          WHERE r.is_current AND coalesce(btrim(r.data ->> n.code), '') <> '' ${scopeGlobal('r')}
        ), dups AS (
          SELECT register_key, code, v FROM vals GROUP BY register_key, code, v HAVING count(*) > 1
        )
        SELECT z.register_key, z.code AS field, array_agg(z.entity_id ORDER BY z.entity_id) AS records, count(*)::int AS records_n, min(z.region_id) AS region_id, count(*) OVER () AS total
        FROM vals z JOIN dups d ON d.register_key = z.register_key AND d.code = z.code AND d.v = z.v
        GROUP BY z.register_key, z.code, z.v ORDER BY z.register_key, z.code LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'register_dates_out_of_order') {
      // CP-01: the earlier date of a declared pair after the later one. Pairs come from the field codes: an opener against a closer
      // with the same stem (work_start_date vs work_end_date, invoice_date vs due_date). Only whole ISO dates compare.
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        WITH df AS (
          SELECT f.register_key, f.code,
            CASE WHEN f.code ~ '(^|_)(start|from|request|raised|submitted|received|applied|issued|disbursed|invoice|incident)(_|$)' THEN 's'
                 WHEN f.code ~ '(^|_)(end|to|approval|resolution|closed|due|paid|accepted|completion|finish)(_|$)' THEN 'e' END AS kind,
            btrim(regexp_replace(f.code, '(^|_)(start|from|request|raised|submitted|received|applied|issued|disbursed|invoice|incident|end|to|approval|resolution|closed|due|paid|accepted|completion|finish|date)(?=(_|$))', '', 'g'), '_') AS stem
          FROM register_fields f WHERE f.is_active AND f.field_type = 'date'
        ), pairs AS (
          SELECT a.register_key, a.code AS earlier, b.code AS later
          FROM df a JOIN df b ON b.register_key = a.register_key AND b.kind = 'e' AND b.stem = a.stem AND b.code <> a.code
          WHERE a.kind = 's'
        )
        SELECT r.register_key, r.entity_id::text AS entity_id, r.region_id, p.earlier, p.later, count(*) OVER () AS total
        FROM register_records r JOIN pairs p ON p.register_key = r.register_key
        WHERE r.is_current
          AND coalesce(r.data ->> p.earlier, '') ~ '^\d{4}-\d{2}-\d{2}$' AND coalesce(r.data ->> p.later, '') ~ '^\d{4}-\d{2}-\d{2}$'
          AND (r.data ->> p.earlier)::date > (r.data ->> p.later)::date ${scopeGlobal('r')}
        ORDER BY r.register_key, r.entity_id LIMIT ${lim}`);
      return fin(rows);
    }
    if (check === 'register_dangling_links') {
      // CP-01: a declared link field (0409 register links, 1088 table links) holding an id that no current record of the target (or row
      // of the fixed source) still has. The catalogues are read through the dq_register_link_fields() door.
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        WITH links AS (SELECT * FROM dq_register_link_fields()), flagged AS (
          SELECT r.register_key, l.field_code AS field, r.entity_id::text AS entity_id, r.region_id, l.target_register AS target
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_register IS NOT NULL
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM register_records t WHERE t.register_key = l.target_register AND t.is_current AND t.entity_id = (r.data ->> l.field_code)::uuid)
            ${scopeGlobal('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'cluster'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM clusters c WHERE c.id = (r.data ->> l.field_code)::uuid)
            ${scopeGlobal('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'company_contact'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM company_contacts k WHERE k.id = (r.data ->> l.field_code)::uuid)
            ${scopeGlobal('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'document_slot'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM document_slots sl WHERE sl.id = (r.data ->> l.field_code)::uuid)
            ${scopeGlobal('r')}
        )
        SELECT register_key, field, entity_id, region_id, target, count(*) OVER () AS total
        FROM flagged ORDER BY register_key, entity_id, field LIMIT ${lim}`);
      return fin(rows);
    }
    // orphan_ids: constraint names and counts, for a settings viewer only
    await this.access.requireAdmin('settings', 'view');
    const j = (await this.db.tx.$queryRaw<{ j: Row[] }[]>(Prisma.sql`SELECT data_quality_orphans() AS j`))[0]!.j;
    const total = j.length;
    return fin(j.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
  }
}
