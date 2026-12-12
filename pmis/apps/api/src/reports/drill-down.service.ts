import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import type { AuthContext } from '../auth/auth.types';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { parse, uuidSchema } from '../common/zod';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';
import { EntityRelatedService } from '../relations/entity-related.service';
import { FilterCatalogService } from '../views/filter-catalog.service';
import { evaluateCalculatedFields, type CalculatedFieldInput, type FormulaAst } from '../reports/formula';
import {
  validateDrillQuery, validateCrossFilters, drillQueryLimit, drillFieldKind,
  type DrillQuery,
} from './drill-query';

const viewStateBody = z.object({
  report_id: z.string().uuid(),
  cross_filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).optional(),
  saved_filter_sets: z.array(z.object({ name: z.string().min(1).max(80), filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })) })).optional(),
  cross_filter_off: z.array(z.string()).optional(),
});

const saveQueryBody = z.object({
  id: z.string().uuid().optional(),
  report_id: z.string().uuid(),
  name: z.string().min(1).max(80),
  query: z.custom<DrillQuery>(),
});

const runQueryBody = z.object({
  report_id: z.string().uuid(),
  query: z.custom<DrillQuery>(),
  /** The merged filter tree (the report's filters + the query's filters), encoded by the web — the same value the register list reads. */
  filter: z.string().max(20000).optional(),
});

const openBody = z.object({
  report_id: z.string().uuid(),
  kind: z.string(),
  id: z.string().uuid(),
  depth: z.number().int().min(1).max(2),
});

const summaryQuery = z.object({
  kind: z.string(),
  id: z.string().uuid(),
  register_key: z.string().optional(),
});

export interface RecordSummary {
  kind: string;
  id: string;
  name: string;
  state: string | null;
  updated_at: string | null;
  fields: { key: string; label: string; value: unknown }[];
  /** The link state (L3): the relations view's groups and their counts. Null for a register row (its links are its site and task). */
  links: { total: number; groups: { group: string; count: number }[] } | null;
  /** The health badge (M5-6): not on main yet, so null until it lands — the web shows the badge only when present. */
  health: { label: string; tone: string } | null;
  site_id: string | null;
  task_id: string | null;
  register_key: string | null;
}

/**
 * C1-4 (migration 10263): advanced drill-down. Level 2 reuses the read-only relations view
 * (EntityRelatedService — every linked record is re-checked at open, and what the caller may not
 * read never appears); the tooltip reads a live record summary with the same grant check; the
 * visual query editor runs over the report's own register through the register read path (module
 * view, regions, row security, latest version) with a strict row limit and an execution timeout.
 * View state and saved queries are the caller's own; another user's state is never listed, read
 * or written. Opening a drill-down from a report and every query run are audited (read).
 *
 * Merge after C1-3 (migration 10262): a drill query may display calc: columns, evaluated here
 * with C1-3's formula module. Without C1-3 the validation refuses calc: columns (the guarded
 * door check below), but the static import still needs C1-3 on main first.
 */
@Injectable()
export class DrillDownService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly related: EntityRelatedService,
    private readonly filters: FilterCatalogService,
  ) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async reportId(value: unknown): Promise<string> {
    if (typeof value !== 'string' || !uuidSchema.safeParse(value).success) {
      throw problems.validation([{ path: '/report_id', code: 'invalid', message: 'report_id is a uuid.' }]);
    }
    return value;
  }

  /** A report the caller may not read is not told apart from a missing one. */
  private async requireReport(reportId: string): Promise<void> {
    const can = await this.run<boolean | null>(Prisma.sql`SELECT public.sv_can_read(${reportId}::uuid, public.app_actor()) AS r`);
    if (!can) throw problems.notFound('The report does not exist or is not visible to you.');
  }

  private async drillEnabled(): Promise<void> {
    const on = await this.run<boolean | null>(Prisma.sql`SELECT public.report_drill_enabled() AS r`);
    if (!on) throw problems.validation([{ path: '/drill_down', code: 'disabled', message: 'Drill-down is switched off.' }]);
  }

  /** The report's screen, columns and stored filters, from the saved view itself. */
  private async reportInfo(reportId: string): Promise<{ screen_key: string | null; columns: string[]; filters: Record<string, unknown> }> {
    const dto = await this.run<{ screen_key?: string | null; columns?: { order?: string[] }; filters?: Record<string, unknown> } | null>(
      Prisma.sql`SELECT public.sv_dto(${reportId}::uuid) AS r`);
    return {
      screen_key: dto?.screen_key ?? null,
      columns: dto?.columns?.order ?? [],
      filters: dto?.filters ?? {},
    };
  }

  private async reportColumns(reportId: string): Promise<string[]> {
    return (await this.run<string[] | null>(Prisma.sql`SELECT public.report_drill_columns(${reportId}::uuid) AS r`)) ?? [];
  }

  /**
   * The report's calculated fields, when C1-3 is on main (the door exists). Without C1-3 the list
   * is empty, so validation refuses calc: columns instead of crashing — the drill-down still works
   * on plain columns. The static import of the formula module still needs C1-3 first (see the
   * class comment); this guard only keeps the runtime from failing on a missing door.
   */
  private async calculatedFields(reportId: string): Promise<CalculatedFieldInput[]> {
    const exists = await this.run<boolean | null>(
      Prisma.sql`SELECT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'report_calculated_fields_json') AS r`);
    if (!exists) return [];
    const fields = await this.run<{ slug: string; formula_ast: FormulaAst }[] | null>(
      Prisma.sql`SELECT public.report_calculated_fields_json(${reportId}::uuid) AS r`);
    return (fields ?? []).map((f) => ({ slug: f.slug, formula_ast: f.formula_ast }));
  }

  /**
   * Opens a drill-down from a report: the linked records of one record, with every grant re-checked
   * at open by the relations view. The open is audited (read). Depth is 1 or 2 — a record can never
   * loop back to itself past the second level.
   */
  async open(auth: AuthContext, body: unknown): Promise<{ kind: string; groups: unknown; depth: number }> {
    const input = parse(openBody, body);
    await this.drillEnabled();
    await this.requireReport(input.report_id);
    const rel = await this.related.related(auth, input.kind, input.id);
    await this.run(Prisma.sql`SELECT log_audit_write('report_drill_down_opened', 'report', ${input.report_id}::text, NULL,
      ${JSON.stringify({ kind: input.kind, id: input.id, depth: input.depth })}::jsonb, NULL) AS r`);
    return { kind: rel.kind, groups: rel.groups, depth: input.depth };
  }

  /**
   * A record summary for the tooltip: name + key fields + state + last update, at most 5 values,
   * with the read grant re-checked at open. A record without grants answers 404 and the tooltip
   * stays hidden. A register row (a report row) is read through the register read path; any other
   * kind goes through the relations view, which also supplies the link state (L3).
   */
  async summary(auth: AuthContext, q: Record<string, unknown>): Promise<RecordSummary> {
    const input = parse(summaryQuery, q);
    const on = await this.run<boolean | null>(Prisma.sql`SELECT public.report_tooltip_enabled() AS r`);
    if (!on) throw problems.validation([{ path: '/tooltip', code: 'disabled', message: 'Record summaries are switched off.' }]);
    if (input.kind === 'register') {
      if (!input.register_key) throw problems.validation([{ path: '/register_key', code: 'required', message: 'A register record needs its register.' }]);
      return this.registerSummary(input.register_key, input.id);
    }
    const rel = await this.related.related(auth, input.kind, input.id);
    const links = {
      total: rel.groups.reduce((n, g) => n + (g.count ?? 0), 0),
      groups: rel.groups.map((g) => ({ group: g.group, register_key: g.register_key ?? null, count: g.count ?? 0, truncated: g.truncated ?? false })),
    };
    return { ...(await this.entitySummary(input.kind, input.id)), links, health: null };
  }

  private async registerSummary(registerKey: string, entityId: string): Promise<RecordSummary> {
    const defs = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${registerKey}`);
    if (!defs[0]) throw problems.notFound('The record does not exist or is not visible to you.');
    const regs = await this.access.requireRegions(defs[0].module_key, 'view');
    const rows = await this.db.tx.$queryRaw<{
      entity_id: string; register_key: string; record_type: string | null; site_id: string | null; site_code: string | null;
      region_id: number | null; state: string; data: Record<string, unknown>; custom: Record<string, unknown>;
      task_id: string | null; created_at: Date; updated_at: Date;
    }[]>(Prisma.sql`SELECT r.entity_id::text AS entity_id, r.register_key, r.record_type, r.site_id::text AS site_id, s.site_code,
        r.region_id, r.state, r.data, r.custom, r.task_id::text AS task_id, r.created_at, r.updated_at
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
      WHERE r.entity_id = ${entityId}::uuid AND r.register_key = ${registerKey} AND r.is_current
        AND NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
        AND (r.is_global OR r.region_id = ANY(${regs}::int[]))`);
    const row = rows[0];
    if (!row) throw problems.notFound('The record does not exist or is not visible to you.');
    const data = (row.data ?? {}) as Record<string, unknown>;
    const name = [data.record_code, data.title].find((v) => typeof v === 'string' && (v as string).trim() !== '') as string | undefined ?? entityId;
    const fields: RecordSummary['fields'] = [];
    for (const [key, value] of Object.entries(data)) {
      if (fields.length >= 2) break;
      if (key === 'record_code' || key === 'title' || key === 'record_id' || key === 'record_no') continue;
      if (value === null || value === undefined || typeof value === 'object') continue;
      fields.push({ key, label: key, value: typeof value === 'string' && value.length > 120 ? `${value.slice(0, 120)}…` : value });
    }
    return {
      kind: 'register', id: row.entity_id, name, state: row.state,
      updated_at: row.updated_at?.toISOString() ?? null, fields, links: null, health: null,
      site_id: row.site_id, task_id: row.task_id, register_key: row.register_key,
    };
  }

  private async entitySummary(kind: string, id: string): Promise<Omit<RecordSummary, 'links' | 'health'>> {
    const base = { kind, id, name: id, state: null as string | null, updated_at: null as string | null, fields: [] as RecordSummary['fields'], site_id: null as string | null, task_id: null as string | null, register_key: null as string | null };
    if (kind === 'site') {
      const rows = await this.db.tx.$queryRaw<{ site_code: string }[]>(Prisma.sql`SELECT site_code FROM sites WHERE id = ${id}::uuid`);
      if (!rows[0]) throw problems.notFound();
      return { ...base, name: rows[0].site_code };
    }
    if (kind === 'task') {
      const rows = await this.db.tx.$queryRaw<{ title: string; state: string }[]>(Prisma.sql`SELECT coalesce(d.code || ' ' || d.name_en, t.id::text) AS title, t.state::text AS state
        FROM task_instances t JOIN task_definitions d ON d.id = t.task_def_id WHERE t.id = ${id}::uuid`);
      if (!rows[0]) throw problems.notFound();
      return { ...base, name: rows[0].title, state: rows[0].state };
    }
    if (kind === 'snag') {
      const rows = await this.db.tx.$queryRaw<{ title: string; state: string }[]>(Prisma.sql`SELECT title, status::text AS state FROM snags WHERE id = ${id}::uuid`);
      if (!rows[0]) throw problems.notFound();
      return { ...base, name: rows[0].title, state: rows[0].state };
    }
    if (kind === 'document') {
      const rows = await this.db.tx.$queryRaw<{ title: string; state: string }[]>(Prisma.sql`SELECT coalesce(dt.name_en, x.id::text) AS title, x.status::text AS state
        FROM document_slots x JOIN document_types dt ON dt.id = x.doc_type_id WHERE x.id = ${id}::uuid`);
      if (!rows[0]) throw problems.notFound();
      return { ...base, name: rows[0].title, state: rows[0].state };
    }
    if (kind === 'company') {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM external_parties WHERE id = ${id}::uuid`);
      if (!rows[0]) throw problems.notFound();
      return base;
    }
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id::text AS id FROM warehouse_items WHERE id = ${id}::uuid`);
    if (!rows[0]) throw problems.notFound();
    return base;
  }

  /** The caller's own view state for a report (active cross-filters, named sets, opted-out elements). */
  async viewState(reportId: string): Promise<unknown> {
    const id = await this.reportId(reportId);
    await this.requireReport(id);
    return this.run(Prisma.sql`SELECT public.report_view_state_json(${id}::uuid) AS r`);
  }

  /** Saves the caller's own view state for a report (upsert; the caller's own working state, no audit). */
  async saveViewState(body: unknown): Promise<unknown> {
    const input = parse(viewStateBody, body);
    await this.requireReport(input.report_id);
    const columns = await this.reportColumns(input.report_id);
    const checked = validateCrossFilters(input.cross_filters ?? [], columns);
    if (!checked.valid) {
      throw problems.validation(checked.errors.map((message) => ({ path: '/cross_filters', code: 'invalid', message })));
    }
    for (const set of input.saved_filter_sets ?? []) {
      const setChecked = validateCrossFilters(set.filters, columns);
      if (!setChecked.valid) {
        throw problems.validation(setChecked.errors.map((message) => ({ path: '/saved_filter_sets', code: 'invalid', message })));
      }
    }
    return this.run(Prisma.sql`SELECT public.report_view_state_save(${input.report_id}::uuid,
      ${JSON.stringify(input.cross_filters ?? [])}::jsonb, ${JSON.stringify(input.saved_filter_sets ?? [])}::jsonb,
      ${JSON.stringify(input.cross_filter_off ?? [])}::jsonb) AS r`);
  }

  /** The caller's own saved drill queries for a report, newest first. */
  async listQueries(reportId: string): Promise<unknown> {
    const id = await this.reportId(reportId);
    await this.requireReport(id);
    return this.run(Prisma.sql`SELECT public.report_drill_queries_json(${id}::uuid) AS r`);
  }

  /** Creates or edits the caller's own saved drill query (the query is validated before saving). */
  async saveQuery(body: unknown): Promise<unknown> {
    const input = parse(saveQueryBody, body);
    await this.requireReport(input.report_id);
    const columns = await this.reportColumns(input.report_id);
    const calc = await this.calculatedFields(input.report_id);
    const checked = validateDrillQuery(input.query, columns, calc.map((f) => f.slug));
    if (!checked.valid) {
      throw problems.validation(checked.errors.map((message) => ({ path: '/query', code: 'invalid', message })));
    }
    return this.run(Prisma.sql`SELECT public.report_drill_query_save(${input.id ?? null}::uuid,
      ${input.report_id}::uuid, ${input.name}::text, ${JSON.stringify(input.query)}::jsonb) AS r`);
  }

  /** Deletes the caller's own saved drill query (404 when it is not theirs). */
  async deleteQuery(id: string): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    return this.run(Prisma.sql`SELECT public.report_drill_query_delete(${id}::uuid) AS r`);
  }

  /**
   * Runs a visual drill query over the report's own register: the report's filters (the merged
   * tree the web encoded — compiled against the register's whitelist, exactly as the register list
   * compiles it), the query's sort and limit, and the register read path (module view, regions,
   * row security, latest version). Grants are re-checked on every run; the row limit is strict
   * (default 100, at most 500); the run is timed out by the statement timeout and logged in the
   * activity log. Calc: display columns are evaluated after the read, in dependency order.
   */
  async runQuery(body: unknown): Promise<{ report_id: string; register_key: string; columns: string[]; rows: Record<string, unknown>[]; count: number; limit: number; truncated: boolean }> {
    const input = parse(runQueryBody, body);
    await this.drillEnabled();
    await this.requireReport(input.report_id);
    const info = await this.reportInfo(input.report_id);
    if (!info.screen_key?.startsWith('register-')) {
      throw problems.validation([{ path: '/report_id', code: 'invalid', message: 'A drill query runs on a register report.' }]);
    }
    const registerKey = info.screen_key.slice('register-'.length);
    const columns = await this.reportColumns(input.report_id);
    const calc = await this.calculatedFields(input.report_id);
    const checked = validateDrillQuery(input.query, columns, calc.map((f) => f.slug));
    if (!checked.valid) {
      throw problems.validation(checked.errors.map((message) => ({ path: '/query', code: 'invalid', message })));
    }
    const limit = drillQueryLimit(input.query);
    const defs = await this.db.tx.$queryRaw<{ module_key: string }[]>(Prisma.sql`SELECT module_key FROM register_definitions WHERE register_key = ${registerKey}`);
    if (!defs[0]) throw problems.notFound('The register of this report does not exist.');
    const regs = await this.access.requireRegions(defs[0].module_key, 'view');
    const timeoutMs = (await this.run<number | null>(Prisma.sql`SELECT public.report_drill_timeout_ms() AS r`)) ?? 10000;
    await this.db.tx.$queryRaw(Prisma.sql`SELECT set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`);
    const adv = input.filter
      ? await this.filters.fromQuery(info.screen_key, { filter: input.filter }).catch((e) => { const p = mapDbError(e); if (p) throw p; throw e; })
      : null;
    const conds: Prisma.Sql[] = [
      Prisma.sql`r.register_key = ${registerKey}`,
      Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`,
      Prisma.sql`NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`,
    ];
    if (adv) conds.push(adv);
    const order = input.query.sort
      ? Prisma.sql`ORDER BY ${this.fieldExpr(input.query.sort.field)} ${input.query.sort.dir === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`}, r.created_at DESC, r.id DESC`
      : Prisma.sql`ORDER BY r.created_at DESC, r.id DESC`;
    const rows = await this.db.tx.$queryRaw<{
      entity_id: string; site_id: string | null; site_code: string | null; region_id: number | null;
      record_type: string | null; state: string; data: Record<string, unknown>; custom: Record<string, unknown>;
      task_id: string | null; created_at: Date; updated_at: Date;
    }[]>(Prisma.sql`SELECT r.entity_id::text AS entity_id, r.site_id::text AS site_id, s.site_code, r.region_id,
        r.record_type, r.state, r.data, r.custom, r.task_id::text AS task_id, r.created_at, r.updated_at
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
      WHERE ${Prisma.join(conds, ' AND ')} ${order} LIMIT ${limit + 1}`);
    const truncated = rows.length > limit;
    const page = truncated ? rows.slice(0, limit) : rows;
    const requested = input.query.columns;
    const calcRequested = requested.filter((c) => c.startsWith('calc:'));
    const out: Record<string, unknown>[] = page.map((row) => {
      const data = (row.data ?? {}) as Record<string, unknown>;
      const cust = (row.custom ?? {}) as Record<string, unknown>;
      const rowMap: Record<string, unknown> = {
        ...data,
        ...Object.fromEntries(Object.entries(cust).flatMap(([k, v]) => [[k, v], [`cf:${k}`, v]])),
        site_code: row.site_code ?? null,
        region: row.region_id,
        record_type: row.record_type ?? null,
        state: row.state ?? null,
      };
      const evaluated = calcRequested.length ? evaluateCalculatedFields(calc, rowMap) : rowMap;
      const values: Record<string, unknown> = {};
      for (const code of requested) {
        if (code === 'site_code') values[code] = row.site_code ?? null;
        else if (code === 'region') values[code] = row.region_id;
        else if (code === 'record_type') values[code] = row.record_type ?? null;
        else if (code === 'state') values[code] = row.state ?? null;
        else values[code] = evaluated[code] ?? evaluated[code.replace(/^cf:/, '')] ?? null;
      }
      return {
        entity_id: row.entity_id, site_id: row.site_id, task_id: row.task_id, register_key: registerKey,
        updated_at: row.updated_at?.toISOString() ?? null, values,
      };
    });
    await this.run(Prisma.sql`SELECT log_audit_write('report_drill_query_run', 'report', ${input.report_id}::text, NULL,
      ${JSON.stringify({ columns: requested, filters: input.query.filters ?? [], sort: input.query.sort ?? null, limit, rows: out.length, truncated })}::jsonb, NULL) AS r`);
    return { report_id: input.report_id, register_key: registerKey, columns: requested, rows: out, count: out.length, limit, truncated };
  }

  /** The SQL expression of a sortable, filterable column (calc: columns never reach here — validation refuses them). */
  private fieldExpr(code: string): Prisma.Sql {
    const kind = drillFieldKind(code);
    if (kind === 'calculated') throw problems.validation([{ path: '/query/sort', code: 'invalid', message: 'A calculated field cannot be sorted in the database.' }]);
    if (code === 'site_code') return Prisma.sql`s.site_code`;
    if (code === 'region') return Prisma.sql`r.region_id`;
    if (code === 'record_type') return Prisma.sql`r.record_type`;
    if (code === 'state') return Prisma.sql`r.state`;
    if (kind === 'custom') return Prisma.sql`r.custom ->> ${code.slice(3)}`;
    return Prisma.sql`r.data ->> ${code}`;
  }
}
