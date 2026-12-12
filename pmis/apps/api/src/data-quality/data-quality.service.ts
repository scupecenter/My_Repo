import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

export const DQ_CHECKS = ['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'stale_sites'] as const;
const STAGES = ['entry', 'in_review', 'in_approval', 'approved'] as const;
export interface StageRule { register_key: string; field_code: string; stage: string }
type Check = (typeof DQ_CHECKS)[number];
/** Site columns an admin may require (the closed list of migration 0476). Never user input in the SQL: only the list entries are used. */
const SITE_FIELDS = ['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'] as const;

export interface DataQualitySettingsDto {
  enabled: boolean; checks: string[]; required_site_fields: string[]; max_rows: number;
  /** GR-11: days without a change after which a site is stale (0 = off), the data owner per register, the field-required-at-stage rules. */
  stale_days: number; register_owners: Record<string, string>; stage_rules: StageRule[];
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
interface Row { [k: string]: unknown }
export interface DataQualityCheckResult { check: Check; count: number; truncated: boolean; rows: Row[] }

const putBody = z.object({
  enabled: z.boolean(), checks: z.array(z.string()).max(20), required_site_fields: z.array(z.string()).max(20), max_rows: z.number().int(),
  stale_days: z.number().int().optional(), register_owners: z.record(z.string(), z.string()).optional(),
  stage_rules: z.array(z.object({ register_key: z.string(), field_code: z.string(), stage: z.string() }).strict()).max(100).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * Contract 0.15.538 (migration 0476, D3): the read-only data quality report. It writes nothing. Sites, tasks and document slots are read with the
 * regions of the caller (module sites, view); a row carries the site and the name of what is wrong, never the value of a field. The orphan check
 * (constraint names and counts only) needs a settings viewer. Each check is switched on in Settings > Data > Quality.
 */
@Injectable()
export class DataQualityService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  getSettings(): Promise<DataQualitySettingsDto> {
    return this.state(Prisma.sql`SELECT data_quality_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataQualitySettingsDto> {
    const { reason, ...given } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    // a client that does not send the GR-11 keys keeps what is stored
    const cur = await this.getSettings();
    const body = { stale_days: cur.stale_days, register_owners: cur.register_owners, stage_rules: cur.stage_rules, ...given };
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    return this.state(Prisma.sql`SELECT admin_set_data_quality(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
  }

  private async state(sql: Prisma.Sql): Promise<DataQualitySettingsDto> {
    return (await this.db.tx.$queryRaw<{ r: DataQualitySettingsDto }[]>(sql))[0]!.r;
  }

  async report(q: Query): Promise<{ enabled: boolean; max_rows: number; checks: DataQualityCheckResult[] }> {
    const regions = await this.access.requireRegions('sites', 'view');
    const cfg = await this.getSettings();
    const asked = oneParam(q, 'check');
    if (asked !== undefined && !(DQ_CHECKS as readonly string[]).includes(asked)) {
      throw problems.validation([{ path: '/check', code: 'invalid', message: `check is one of ${DQ_CHECKS.join(', ')}.` }]);
    }
    const rawRegion = oneParam(q, 'region_id');
    if (rawRegion !== undefined && !/^[1-9][0-9]{0,3}$/.test(rawRegion)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'A region id.' }]);
    const region = rawRegion === undefined ? null : Number(rawRegion);
    if (region !== null && regions !== null && !regions.includes(region)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'Not one of your regions.' }]);
    if (!cfg.enabled) return { enabled: false, max_rows: cfg.max_rows, checks: [] };
    const on = DQ_CHECKS.filter((c) => cfg.checks.includes(c) && (asked === undefined || asked === c));
    const scope = (alias: string): Prisma.Sql => {
      const c: Prisma.Sql[] = [];
      if (regions !== null) c.push(Prisma.sql`${Prisma.raw(alias)}.region_id = ANY(${regions}::int[])`);
      if (region !== null) c.push(Prisma.sql`${Prisma.raw(alias)}.region_id = ${region}`);
      return c.length ? Prisma.sql` AND ${Prisma.join(c, ' AND ')}` : Prisma.empty;
    };
    const lim = cfg.max_rows;
    const out: DataQualityCheckResult[] = [];
    for (const check of on) out.push(await this.run(check, cfg, scope, lim));
    return { enabled: true, max_rows: lim, checks: out };
  }

  private async run(check: Check, cfg: DataQualitySettingsDto, scope: (a: string) => Prisma.Sql, lim: number): Promise<DataQualityCheckResult> {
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
    if (check === 'stale_sites') {
      // GR-11: no change on the site, its tasks or its register records for stale_days (0 = off). Names the site and the days, never a value.
      if (cfg.stale_days <= 0) return fin([]);
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        SELECT * FROM (
          SELECT s.id::text AS site_id, s.site_code, s.name, s.region_id,
            (CURRENT_DATE - greatest(s.updated_at, coalesce((SELECT max(t.updated_at) FROM task_instances t WHERE t.site_id = s.id), s.updated_at),
                                      coalesce((SELECT max(r.updated_at) FROM register_records r WHERE r.site_id = s.id AND app_region_read(r.is_global, r.region_id)), s.updated_at))::date)::int AS days_since_change
          FROM sites s WHERE s.is_active ${scope('s')}) x
        WHERE x.days_since_change >= ${cfg.stale_days}`).then((all) => all as unknown as Row[]);
      const total = rows.length;
      rows.sort((a, b) => Number(b.days_since_change) - Number(a.days_since_change));
      return fin(rows.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
    }
    // orphan_ids: constraint names and counts, for a settings viewer only
    await this.access.requireAdmin('settings', 'view');
    const j = (await this.db.tx.$queryRaw<{ j: Row[] }[]>(Prisma.sql`SELECT data_quality_orphans() AS j`))[0]!.j;
    const total = j.length;
    return fin(j.slice(0, lim).map((r) => ({ ...r, total })) as (Row & { total: number })[]);
  }

  /**
   * GR-11: the data dictionary, generated from the field definitions of the registers (no value of any record), with the data owner of each register
   * from Settings. Read with the same right as the report (sites, view).
   */
  async dictionary(): Promise<{ registers: { register_key: string; name_en: string; name_ar: string | null; module_key: string; owner: string | null; fields: Row[] }[] }> {
    await this.access.requireRegions('sites', 'view');
    const cfg = await this.getSettings();
    const defs = await this.db.tx.$queryRaw<{ register_key: string; name_en: string; name_ar: string | null; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, name_ar, module_key FROM register_definitions WHERE is_active AND enabled ORDER BY sort_order, register_key`);
    const fields = await this.db.tx.$queryRaw<(Row & { register_key: string })[]>(Prisma.sql`
      SELECT register_key, code, label_en, label_ar, field_type, required, derived, is_actual, section
      FROM register_fields WHERE is_active ORDER BY register_key, sort_order, code`);
    return { registers: defs.map((d) => ({ ...d, owner: cfg.register_owners[d.register_key] ?? null,
      fields: fields.filter((f) => f.register_key === d.register_key).map(({ register_key: _k, ...rest }) => { void _k; return rest; }) })) };
  }

  /**
   * GR-11: completeness % from the stage rules of Settings. A rule counts the latest version of each record that has reached the stage (not voided) and
   * how many of them have the field filled. By register, region and contractor, and a trend by the month the record was created (last 12 months).
   * Derived only; the rows are those the caller's row security lets it read.
   */
  async completeness(): Promise<{ rules: number; by_register: Row[]; by_region: Row[]; by_contractor: Row[]; trend: Row[] }> {
    await this.access.requireRegions('sites', 'view');
    const cfg = await this.getSettings();
    if (cfg.stage_rules.length === 0) return { rules: 0, by_register: [], by_region: [], by_contractor: [], trend: [] };
    const rules = JSON.stringify(cfg.stage_rules.filter((r) => (STAGES as readonly string[]).includes(r.stage)));
    const base = Prisma.sql`
      WITH rules AS (SELECT x ->> 'register_key' AS rk, x ->> 'field_code' AS fc, x ->> 'stage' AS st FROM jsonb_array_elements(${rules}::jsonb) x),
      rec AS (
        SELECT r.register_key, r.region_id, r.external_party_id, r.created_at, (nullif(btrim(r.data ->> ru.fc), '') IS NOT NULL) AS ok
        FROM register_records r JOIN rules ru ON ru.rk = r.register_key
        WHERE r.state <> 'voided' AND app_region_read(r.is_global, r.region_id) AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
          AND array_position(ARRAY['entry', 'in_review', 'in_approval', 'approved'], r.state) >= array_position(ARRAY['entry', 'in_review', 'in_approval', 'approved'], ru.st))`;
    const q = (sel: Prisma.Sql, extra: Prisma.Sql) => this.db.tx.$queryRaw<Row[]>(Prisma.sql`${base}
      SELECT ${sel}, count(*)::int AS total, (count(*) FILTER (WHERE rec.ok))::int AS complete,
             round(100.0 * (count(*) FILTER (WHERE rec.ok)) / count(*), 1)::float8 AS pct
      FROM rec ${extra}`);
    const [by_register, by_region, by_contractor, trend] = await Promise.all([
      q(Prisma.sql`rec.register_key`, Prisma.sql`GROUP BY rec.register_key ORDER BY rec.register_key`),
      q(Prisma.sql`rec.region_id`, Prisma.sql`GROUP BY rec.region_id ORDER BY rec.region_id`),
      q(Prisma.sql`rec.external_party_id::text AS party_id, p.name`, Prisma.sql`JOIN external_parties p ON p.id = rec.external_party_id GROUP BY rec.external_party_id, p.name ORDER BY p.name`),
      q(Prisma.sql`to_char(date_trunc('month', rec.created_at), 'YYYY-MM') AS month`, Prisma.sql`WHERE rec.created_at >= date_trunc('month', now()) - interval '11 months' GROUP BY 1 ORDER BY 1`),
    ]);
    return { rules: cfg.stage_rules.length, by_register, by_region, by_contractor, trend };
  }
}
