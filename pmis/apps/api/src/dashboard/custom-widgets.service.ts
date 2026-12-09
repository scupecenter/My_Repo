import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { mapDbError } from "../common/db-errors";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { FilterCatalogService } from "../views/filter-catalog.service";
import { parseFilterTree } from "../views/filter-compiler";
import { customWidgetsPutSchema, type CustomWidget } from "./custom-widgets.schema";

/**
 * Custom metric widgets of the dashboard (contract 0.15.594, migration 0886). A widget is a register, a filter (the saved-views AND/OR tree), a measure
 * (count, share, average days) and an optional chart. The value is read with the engine of the register list: the filter compiler of the register screen,
 * the caller's region scope on the register's module, latest version of each record, hidden fields stripped. The definitions are the setting
 * dashboard.custom_widgets (Settings > Dashboard, admin.settings, reason, If-Match); each one is a card of the dashboard catalogue.
 */
@Injectable()
export class CustomWidgetsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly filters: FilterCatalogService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async dto(j: Record<string, unknown>) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by as string}::uuid`;
      updated_by = { id: j.updated_by as string, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { version: j.version as number, items: (j.items as CustomWidget[]) ?? [], updated_at: (j.updated_at as string | null) ?? null, updated_by };
  }

  /** GET /settings/dashboard/custom-widgets */
  async list(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.dto(await this.one<Record<string, unknown>>(Prisma.sql`SELECT custom_widgets_json() AS r`));
  }

  /** The filter tree and the date fields of one item are checked against the register's whitelist for the caller (a field the register no longer has is 422). */
  private async checkItem(w: CustomWidget, i: number): Promise<void> {
    const screen = `register-${w.register_key}`;
    if (w.filter !== undefined && w.filter !== null) {
      parseFilterTree(w.filter, `/items/${i}/filter`);
      await this.filters.validate(screen, w.filter, `/items/${i}/filter`);
    }
    if (w.measure === "overdue_share" && !w.sla_days) throw problems.validation([{ path: `/items/${i}/sla_days`, code: "invalid", message: "A whole number of days from 1 to 365." }]);
    if (w.measure === "avg_days") {
      const cat = await this.filters.catalog(screen);
      for (const [path, code] of [["date_from", w.date_from], ["date_to", w.date_to]] as const) {
        const f = code ? cat.get(code) : undefined;
        if (!f || f.type !== "date") throw problems.validation([{ path: `/items/${i}/${path}`, code: "invalid", message: "A date field of the register." }]);
      }
    }
  }

  /** PUT /settings/dashboard/custom-widgets */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(customWidgetsPutSchema, raw);
    for (const [i, w] of b.items.entries()) await this.checkItem(w, i);
    const items = b.items.map((w) => ({
      code: w.code, name_en: w.name_en, name_ar: w.name_ar, register_key: w.register_key, filter: w.filter ?? null,
      measure: w.measure, date_from: w.measure === "avg_days" ? w.date_from : null, date_to: w.measure === "avg_days" ? w.date_to : null, sla_days: w.measure === "overdue_share" ? w.sla_days : null, chart: w.chart,
    }));
    return this.dto(await this.one<Record<string, unknown>>(Prisma.sql`SELECT admin_save_custom_widgets(${JSON.stringify(items)}::jsonb, ${b.reason}::text, ${version}::int) AS r`));
  }

  /** GET /dashboard/custom-widgets/{code}: the value of one widget for the caller. */
  async value(auth: AuthContext, code: string) {
    await this.access.requireModuleView(auth, "dashboard");
    const all = await this.one<Record<string, unknown>>(Prisma.sql`SELECT custom_widgets_json() AS r`);
    const w = ((all.items as CustomWidget[]) ?? []).find((x) => x.code === code);
    if (!w) throw problems.notFound("The widget does not exist.");
    const def = (await this.db.tx.$queryRaw<{ module_key: string }[]>`SELECT module_key FROM register_definitions WHERE register_key = ${w.register_key} AND is_active AND enabled`)[0];
    const head = { code: w.code, name_en: w.name_en, name_ar: w.name_ar, register_key: w.register_key, measure: w.measure, chart: w.chart };
    if (!def) return { ...head, available: false, reason: "register_unavailable", value: null, unit: null, matching: 0, total: 0, by_state: [] };
    const regs = await this.access.regions(def.module_key, "view");
    if (Array.isArray(regs) && regs.length === 0) return { ...head, available: false, reason: "no_access", value: null, unit: null, matching: 0, total: 0, by_state: [] };
    const screen = `register-${w.register_key}`;
    const compiled = await this.filters.compile(screen as never, { filter: w.filter ? JSON.stringify(w.filter) : undefined });
    const cat = await this.filters.catalog(screen);
    let dateExpr: Prisma.Sql = Prisma.sql`NULL::numeric`;
    let joins: Prisma.Sql = compiled.joins;
    if (w.measure === "avg_days") {
      const keys = [w.date_from, w.date_to].filter((x): x is string => !!x);
      const hidden = await this.filters.hidden(screen, keys);
      const a = w.date_from ? cat.get(w.date_from) : undefined;
      const z = w.date_to ? cat.get(w.date_to) : undefined;
      if (!a || !z || hidden.length > 0) return { ...head, available: false, reason: "field_unavailable", value: null, unit: null, matching: 0, total: 0, by_state: [] };
      dateExpr = Prisma.sql`(${z.expr})::date - (${a.expr})::date`;
      const extra = [a.join, z.join].filter((j): j is Prisma.Sql => j !== undefined);
      if (extra.length) joins = Prisma.sql`${joins} ${Prisma.join(extra, " ")}`;
    }
    const visible = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    const latest = Prisma.sql`NOT EXISTS (SELECT 1 FROM register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`;
    const scope = Prisma.sql`r.register_key = ${w.register_key} AND ${visible} AND ${latest}`;
    const match = compiled.where ? Prisma.sql`(${compiled.where})` : Prisma.sql`true`;
    // overdue_share: open = not approved or voided; overdue = the current level has been open longer than the widget's own sla_days (never hardcoded)
    const open = Prisma.sql`r.state NOT IN ('approved', 'voided')`;
    const overdue = Prisma.sql`(r.level_opened_at IS NOT NULL AND r.level_opened_at < now() - make_interval(days => ${w.sla_days ?? 0}::int))`;
    const rows = await this.db.tx.$queryRaw<{ total: bigint; matching: bigint; open_n: bigint; overdue_n: bigint; avg_days: number | null; state: string | null }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE ${scope}) AS total, count(*) FILTER (WHERE ${scope} AND ${match}) AS matching,
             count(*) FILTER (WHERE ${scope} AND ${match} AND ${open}) AS open_n, count(*) FILTER (WHERE ${scope} AND ${match} AND ${open} AND ${overdue}) AS overdue_n,
             avg(${dateExpr}) FILTER (WHERE ${scope} AND ${match})::float8 AS avg_days, NULL::text AS state
      FROM register_records r LEFT JOIN sites s ON s.id = r.site_id ${joins} WHERE r.register_key = ${w.register_key}`);
    const total = Number(rows[0]?.total ?? 0);
    const matching = Number(rows[0]?.matching ?? 0);
    let by_state: { state: string; count: number }[] = [];
    if (w.chart !== "none") {
      const st = await this.db.tx.$queryRaw<{ state: string; n: bigint }[]>(Prisma.sql`
        SELECT r.state AS state, count(*) AS n FROM register_records r LEFT JOIN sites s ON s.id = r.site_id ${compiled.joins}
        WHERE ${scope} AND ${match} GROUP BY r.state ORDER BY count(*) DESC, r.state`);
      by_state = st.map((x) => ({ state: x.state, count: Number(x.n) }));
    }
    let list: { entity_id: string; site_code: string | null; state: string; updated_at: string }[] | undefined;
    if (w.chart === "list") {
      const lr = await this.db.tx.$queryRaw<{ entity_id: string; site_code: string | null; state: string; updated_at: Date }[]>(Prisma.sql`
        SELECT r.entity_id::text AS entity_id, s.site_code, r.state, r.updated_at FROM register_records r LEFT JOIN sites s ON s.id = r.site_id ${compiled.joins}
        WHERE ${scope} AND ${match} ORDER BY r.updated_at DESC, r.entity_id LIMIT 10`);
      list = lr.map((x) => ({ entity_id: x.entity_id, site_code: x.site_code, state: x.state, updated_at: x.updated_at.toISOString() }));
    }
    let points: { site_id: string; site_code: string; latitude: number; longitude: number; count: number }[] | undefined;
    if (w.chart === "map") {
      const pr = await this.db.tx.$queryRaw<{ site_id: string; site_code: string; latitude: number; longitude: number; n: bigint }[]>(Prisma.sql`
        SELECT s.id::text AS site_id, s.site_code, s.latitude::float8 AS latitude, s.longitude::float8 AS longitude, count(*) AS n
        FROM register_records r JOIN sites s ON s.id = r.site_id ${compiled.joins}
        WHERE ${scope} AND ${match} AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL
        GROUP BY s.id, s.site_code, s.latitude, s.longitude ORDER BY count(*) DESC, s.site_code LIMIT 200`);
      points = pr.map((x) => ({ site_id: x.site_id, site_code: x.site_code, latitude: x.latitude, longitude: x.longitude, count: Number(x.n) }));
    }
    const round1 = (n: number) => Math.round(n * 10) / 10;
    let value: number | null;
    let unit: string;
    if (w.measure === "count") { value = matching; unit = "count"; }
    else if (w.measure === "share") { value = total > 0 ? round1((100 * matching) / total) : null; unit = "pct"; }
    else if (w.measure === "overdue_share") {
      const openN = Number(rows[0]?.open_n ?? 0);
      value = openN > 0 ? round1((100 * Number(rows[0]?.overdue_n ?? 0)) / openN) : null; unit = "pct";
    }
    else { value = rows[0]?.avg_days == null ? null : round1(rows[0].avg_days); unit = "days"; }
    return { ...head, available: true, reason: null, value, unit, matching, total, by_state, ...(list ? { rows: list } : {}), ...(points ? { points } : {}) };
  }
}
