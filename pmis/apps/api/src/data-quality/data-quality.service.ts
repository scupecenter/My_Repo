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

export const DQ_CHECKS = ['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'] as const;
type Check = (typeof DQ_CHECKS)[number];
/** Site columns an admin may require (the closed list of migration 0476). Never user input in the SQL: only the list entries are used. */
const SITE_FIELDS = ['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'] as const;

export interface DataQualitySettingsDto {
  enabled: boolean; checks: string[]; required_site_fields: string[]; required_register_fields: string[]; max_rows: number;
  updated_at: string | null; updated_by: unknown; version: number; can_edit: boolean;
}
interface Row { [k: string]: unknown }
export interface DataQualityCheckResult { check: Check; count: number; truncated: boolean; rows: Row[] }

const putBody = z.object({
  enabled: z.boolean(), checks: z.array(z.string()).max(20), required_site_fields: z.array(z.string()).max(20), required_register_fields: z.array(z.string()).max(40).optional(), max_rows: z.number().int(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/**
 * Contract 0.15.538 (migration 0476, D3): the read-only data quality report. It writes nothing. Sites, tasks and document slots are read with the
 * regions of the caller (module sites, view); a row carries the site and the name of what is wrong, never the value of a field. The orphan check
 * (constraint names and counts only) needs a settings viewer. Each check is switched on in Settings > Data > Quality.
 * Contract 0.15.4127 (migration 4127, CP-01, with the R-3 register-completeness fields folded in): four register checks join the same engine, off
 * until switched on. Register records are read with the caller's regions by the register visibility rule (is_global OR region visible); only the
 * current (is_current) version of a record is checked. register_required_empty also reads the admin-designated required_register_fields (closed
 * list; the default carries the R-3 fields). register_dangling_links tests the declared links through the dq_register_link_fields() door (the
 * catalogues are definer-owned). The shared value of a duplicate is never returned, only the record ids.
 */
@Injectable()
export class DataQualityService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  getSettings(): Promise<DataQualitySettingsDto> {
    return this.state(Prisma.sql`SELECT data_quality_state() AS r`);
  }

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<DataQualitySettingsDto> {
    const { reason, ...body } = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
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
    const scopeReg = (alias: string): Prisma.Sql => {
      const c: Prisma.Sql[] = [];
      if (regions !== null) c.push(Prisma.sql`(${Prisma.raw(alias)}.is_global OR ${Prisma.raw(alias)}.region_id = ANY(${regions}::int[]))`);
      if (region !== null) c.push(Prisma.sql`(${Prisma.raw(alias)}.region_id = ${region} OR ${Prisma.raw(alias)}.is_global)`);
      return c.length ? Prisma.sql` AND ${Prisma.join(c, ' AND ')}` : Prisma.empty;
    };
    const lim = cfg.max_rows;
    const out: DataQualityCheckResult[] = [];
    for (const check of on) out.push(await this.run(check, cfg, scope, scopeReg, lim));
    return { enabled: true, max_rows: lim, checks: out };
  }

  private async run(check: Check, cfg: DataQualitySettingsDto, scope: (a: string) => Prisma.Sql, scopeReg: (a: string) => Prisma.Sql, lim: number): Promise<DataQualityCheckResult> {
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
      // CP-01: a current record missing a required field (register_fields.required) or an admin-designated expected field
      // (required_register_fields, default = the R-3 completeness fields). A designated pair that is not an active field reports nothing.
      const rf = cfg.required_register_fields ?? [];
      const rows = await this.db.tx.$queryRaw<(Row & { total: bigint })[]>(Prisma.sql`
        WITH exp AS (
          SELECT f.register_key, f.code FROM register_fields f WHERE f.is_active AND NOT f.derived AND f.required
          UNION
          SELECT f.register_key, f.code FROM register_fields f
            JOIN (SELECT split_part(x, '.', 1) AS rk, split_part(x, '.', 2) AS cd FROM unnest(${rf}::text[]) AS u(x)) d
              ON d.rk = f.register_key AND d.cd = f.code
           WHERE f.is_active
        ), flagged AS (
          SELECT r.register_key, r.entity_id::text AS entity_id, r.region_id, e.code
          FROM register_records r JOIN exp e ON e.register_key = r.register_key
          WHERE r.is_current AND coalesce(btrim(r.data ->> e.code), '') = '' ${scopeReg('r')}
        )
        SELECT register_key, entity_id, region_id, array_agg(code ORDER BY code) AS fields, count(*) OVER () AS total
        FROM flagged GROUP BY register_key, entity_id, region_id ORDER BY register_key, entity_id LIMIT ${lim}`);
      return fin(rows);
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
          WHERE r.is_current AND coalesce(btrim(r.data ->> n.code), '') <> '' ${scopeReg('r')}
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
          AND (r.data ->> p.earlier)::date > (r.data ->> p.later)::date ${scopeReg('r')}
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
            ${scopeReg('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'cluster'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM clusters c WHERE c.id = (r.data ->> l.field_code)::uuid)
            ${scopeReg('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'company_contact'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM company_contacts k WHERE k.id = (r.data ->> l.field_code)::uuid)
            ${scopeReg('r')}
          UNION ALL
          SELECT r.register_key, l.field_code, r.entity_id::text, r.region_id, l.target_source
          FROM register_records r JOIN links l ON l.register_key = r.register_key AND l.target_source = 'document_slot'
          WHERE r.is_current
            AND coalesce(r.data ->> l.field_code, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            AND NOT EXISTS (SELECT 1 FROM document_slots sl WHERE sl.id = (r.data ->> l.field_code)::uuid)
            ${scopeReg('r')}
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
