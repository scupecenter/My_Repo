import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

/** The Finance hub summary (contract 0.15.361, migration 0406): one card per register, null when the caller cannot view the register's module. */
export interface FinanceHubAdvances {
  open_count: number;
  overdue_count: number;
  /** Total open balance of the advances fin_amounts_visible shows the caller amounts of; null when that is none. */
  open_amount: number | null;
  currency: string;
}
export interface FinanceHubInvoices {
  open_count: number;
  by_state: Record<string, number>;
  aging: { upto: number | null; count: number }[];
  overdue_count: number;
}
interface FinanceHubCostPackage { package: string; budget: number | null; baseline: number; committed: number; invoiced: number; forecast: number }
export interface FinanceHubCost {
  currency: string;
  packages: FinanceHubCostPackage[];
  /** Invoiced amount of invoices whose order is not on exactly one package of the BOQ. */
  unassigned_invoiced: number;
  invoiced_by_region: { region_id: number | null; name_en: string | null; name_ar: string | null; invoiced: number }[];
  /** BOQ lines without a unit price (counted as 0). */
  lines_without_price: number;
}
export interface FinanceHubSummary {
  advances: FinanceHubAdvances | null;
  invoices: FinanceHubInvoices | null;
  cost: FinanceHubCost | null;
}

/** One row of the outstanding-advances money tile (contract 0.15.1004, migration 0816): the money in the field of one custodian on one site. */
interface FinanceHubOutstandingRow {
  custodian_user_id: string | null;
  custodian_name: string | null;
  site_id: string | null;
  site_code: string | null;
  site_name: string | null;
  site_name_ar: string | null;
  open_count: number;
  /** Total open balance of the advances fin_amounts_visible shows the caller amounts of; null when that is none. */
  open_amount: number | null;
}
export interface FinanceHubOutstanding {
  rows: FinanceHubOutstandingRow[] | null;
  currency: string;
}

const INV_STATES = ['Received', 'UnderReview', 'Approved', 'Disputed'] as const;
const DEFAULTS = { settle_warn_days: 30, aging_days: [30, 60] as number[] };

/**
 * The Finance hub landing page (owner decision D57, 2026-11-27): read-only summary cards over the two separate registers. Every row counted is a row
 * the register screen would show the caller: the register's own module and region visibility (wf_actor_regions through AccessService, like the
 * registers list) and the latest version only. Advance amounts follow fin_amounts_visible(), the rule the register itself applies (0.15.103): the
 * open-balance total covers only the advances whose amounts the caller may see, and is null when there is no such advance, so the card never leaks
 * an amount. The thresholds (advance warning days, invoice aging bounds) come from the finance_hub section of ui.features (the seed when unset).
 */
@Injectable()
export class FinanceHubService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async summary(): Promise<FinanceHubSummary> {
    const s = await this.settings();
    const [advances, invoices, cost] = await Promise.all([this.advances(s.settle_warn_days), this.invoices(s.aging_days), this.cost(s.cost_budget)]);
    return { advances, invoices, cost };
  }

  /** The finance_hub section of ui.features, with the seed as the fallback of each value. */
  private async settings(): Promise<{ settle_warn_days: number; aging_days: number[]; cost_budget: Record<string, number> }> {
    const rows = await this.db.tx.$queryRaw<{ s: { settle_warn_days?: number; aging_days?: number[]; cost_budget?: Record<string, number> } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`);
    const s = rows[0]?.s ?? null;
    const raw = Array.isArray(s?.aging_days) ? s.aging_days.map(Number) : [];
    const aging = raw.length >= 2 && raw.length <= 6 && raw.every((n, i) => Number.isInteger(n) && n >= 1 && (i === 0 || n > raw[i - 1]!)) ? raw : DEFAULTS.aging_days;
    const warn = typeof s?.settle_warn_days === 'number' && s.settle_warn_days >= 1 ? s.settle_warn_days : DEFAULTS.settle_warn_days;
    return { settle_warn_days: warn, aging_days: aging, cost_budget: s?.cost_budget && typeof s.cost_budget === 'object' ? s.cost_budget : {} };
  }

  /**
   * The outstanding-advances money tile (B4): the open advances grouped by custodian and site, read only. The counted rows
   * are the rows the register screen would show the caller (module and region visibility like the registers list, latest version only); each row's
   * amount covers only the advances whose amounts fin_amounts_visible() already shows the caller and is null when there is no such advance in the
   * row. Null rows = the financial_advances module is not the caller's.
   */
  async outstanding(): Promise<FinanceHubOutstanding> {
    const regs = await this.access.regions('financial_advances', 'view');
    if (regs !== null && regs.length === 0) return { rows: null, currency: 'LYD' };
    const rows = await this.db.tx.$queryRaw<
      { custodian_user_id: string | null; custodian_name: string | null; site_id: string | null; site_code: string | null; site_name: string | null; site_name_ar: string | null; open_count: bigint; open_amount: string | null }[]
    >(Prisma.sql`SELECT custodian_user_id, custodian_name, site_id, site_code, site_name, site_name_ar, open_count, open_amount FROM finance_hub_outstanding()`);
    return {
      rows: rows.map((r) => ({ ...r, open_count: Number(r.open_count), open_amount: r.open_amount == null ? null : Number(r.open_amount) })),
      currency: 'LYD',
    };
  }

  /** Latest-version rows of one register, with the region visibility of the register list screen. Null = the module is not the caller's. */
  private async advances(warnDays: number): Promise<FinanceHubAdvances | null> {
    const regs = await this.access.regions('financial_advances', 'view');
    if (regs !== null && regs.length === 0) return null;
    const rows = await this.db.tx.$queryRaw<{ open_count: bigint; overdue_count: bigint; open_amount: string | null }[]>(
      Prisma.sql`SELECT open_count, overdue_count, open_amount FROM finance_hub_advances(${warnDays}::int)`);
    const row = rows[0];
    return { open_count: Number(row?.open_count ?? 0), overdue_count: Number(row?.overdue_count ?? 0), open_amount: row?.open_amount == null ? null : Number(row.open_amount), currency: 'LYD' };
  }

  /**
   * Project door for a register-record alias `r` (12312, merged before this carrier in
   * sequence): the totals below count only rows whose site project is inside the
   * caller's (module, view) project filter, exactly as the register list does; a
   * record with no site or a site with no project is global. Guarded on the 12312
   * door existing, so this carrier still runs standalone before that merge; once
   * 12312 lands the filter is always applied (null = System Admin only).
   */
  private async projectReach(module: string): Promise<Prisma.Sql> {
    const door = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
      SELECT to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")') IS NOT NULL AS ok`);
    if (!door[0]?.ok) return Prisma.empty;
    const rows = await this.db.tx.$queryRaw<{ p: string[] | null }[]>(Prisma.sql`
      SELECT app_actor_project_filter(${module}, 'view'::"PermissionAction")::text[] AS p`);
    const projs = rows[0]?.p;
    if (projs === null) return Prisma.empty; // null = System Admin, unrestricted
    return Prisma.sql`AND (r.site_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.sites ps WHERE ps.id = r.site_id AND ps.project_id IS NOT NULL AND ps.project_id <> ALL(${projs ?? []}::uuid[])))`;
  }

  private async invoices(aging: number[]): Promise<FinanceHubInvoices | null> {
    const regs = await this.access.regions('invoices', 'view');
    if (regs !== null && regs.length === 0) return null;
    const vis = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    const proj = await this.projectReach('invoices');
    const rows = await this.db.tx.$queryRaw<{ state: string | null; cnt: bigint; age_days: number | null; overdue: bigint }[]>(Prisma.sql`
      SELECT r.data ->> 'invoice_state' AS state,
             count(*) FILTER (WHERE r.data ->> 'invoice_state' NOT IN ('Paid', 'Cancelled') OR r.data ->> 'invoice_state' IS NULL) AS cnt,
             public.cal_today() - nullif(r.data ->> 'received_date', '')::date AS age_days,
             count(*) FILTER (WHERE (r.data ->> 'invoice_state' NOT IN ('Paid', 'Cancelled') OR r.data ->> 'invoice_state' IS NULL)
                              AND nullif(r.data ->> 'due_date', '')::date < public.cal_today()) AS overdue
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${vis} ${proj}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1, 3`);
    const by_state: Record<string, number> = { Received: 0, UnderReview: 0, Approved: 0, Disputed: 0 };
    const buckets = [...aging.map((upto) => ({ upto: upto as number | null, count: 0 })), { upto: null as number | null, count: 0 }];
    let open = 0, overdue = 0;
    for (const row of rows) {
      const cnt = Number(row.cnt);
      open += cnt;
      overdue += Number(row.overdue);
      if (row.state && (INV_STATES as readonly string[]).includes(row.state)) by_state[row.state] = (by_state[row.state] ?? 0) + cnt;
      if (row.age_days != null && row.state !== 'Paid' && row.state !== 'Cancelled') {
        const age = row.age_days;
        const at = aging.findIndex((b) => age <= b);
        buckets[at === -1 ? buckets.length - 1 : at]!.count += cnt;
      }
    }
    return { open_count: open, by_state, aging: buckets, overdue_count: overdue };
  }

  /**
   * G-4, derived only. Per package of the Contract Quantities (BOQ) register: the budget (a setting), the baseline (contract quantity x unit price), the committed
   * value (the lines whose order is linked, so the PO exists) and the invoiced amount (invoices not Cancelled or Disputed, put on a package through the order
   * they name; an invoice whose order is on no package, or on several, is counted apart). The forecast is the largest of baseline, committed and invoiced, so it
   * never falls below what is already invoiced. Null when the caller cannot view the BOQ register; the invoiced part is left at 0 when the caller cannot view invoices.
   */
  private async cost(budget: Record<string, number>): Promise<FinanceHubCost | null> {
    const boqRegs = await this.access.regions('contract_boq', 'view');
    if (boqRegs !== null && boqRegs.length === 0) return null;
    const invRegs = await this.access.regions('invoices', 'view');
    const canInv = !(invRegs !== null && invRegs.length === 0);
    const bvis = boqRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${boqRegs}::int[]))`;
    const ivis = invRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${invRegs}::int[]))`;
    const bproj = await this.projectReach('contract_boq');
    const iproj = canInv ? await this.projectReach('invoices') : Prisma.empty;
    const lines = await this.db.tx.$queryRaw<{ pkg: string | null; po: string | null; val: string | null; priced: boolean }[]>(Prisma.sql`
      SELECT r.data ->> 'package' AS pkg, nullif(r.data ->> 'procurement_record_id', '') AS po,
             coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0) * coalesce(nullif(r.data ->> 'unit_price', '')::numeric, 0) AS val,
             nullif(r.data ->> 'unit_price', '') IS NOT NULL AS priced
      FROM public.register_records r
      WHERE r.register_key = 'contract_boq' AND ${bvis} ${bproj}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`);
    const invs = canInv ? await this.db.tx.$queryRaw<{ po: string | null; amount: string | null; region_id: number | null; name_en: string | null; name_ar: string | null }[]>(Prisma.sql`
      SELECT nullif(r.data ->> 'procurement_record_id', '') AS po, coalesce(nullif(r.data ->> 'amount', '')::numeric, 0) AS amount, r.region_id, g.name_en, g.name_ar
      FROM public.register_records r LEFT JOIN public.regions g ON g.id = r.region_id
      WHERE r.register_key = 'invoices' AND ${ivis} ${iproj} AND coalesce(r.data ->> 'invoice_state', '') NOT IN ('Cancelled', 'Disputed')
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`) : [];
    const pk = new Map<string, FinanceHubCostPackage>();
    const get = (code: string): FinanceHubCostPackage => {
      let x = pk.get(code);
      if (!x) { x = { package: code, budget: typeof budget[code] === 'number' ? budget[code]! : null, baseline: 0, committed: 0, invoiced: 0, forecast: 0 }; pk.set(code, x); }
      return x;
    };
    for (const code of Object.keys(budget)) get(code);
    const poPackages = new Map<string, Set<string>>();
    let noPrice = 0;
    for (const l of lines) {
      const code = l.pkg ?? '';
      const x = get(code);
      const v = Number(l.val ?? 0);
      x.baseline += v;
      if (!l.priced) noPrice += 1;
      if (l.po) {
        x.committed += v;
        (poPackages.get(l.po) ?? poPackages.set(l.po, new Set()).get(l.po)!).add(code);
      }
    }
    let unassigned = 0;
    const byRegion = new Map<number | null, { region_id: number | null; name_en: string | null; name_ar: string | null; invoiced: number }>();
    for (const i of invs) {
      const amt = Number(i.amount ?? 0);
      const set = i.po ? poPackages.get(i.po) : undefined;
      if (set && set.size === 1) get([...set][0]!).invoiced += amt; else unassigned += amt;
      const g = byRegion.get(i.region_id) ?? { region_id: i.region_id, name_en: i.name_en, name_ar: i.name_ar, invoiced: 0 };
      g.invoiced += amt;
      byRegion.set(i.region_id, g);
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const packages = [...pk.values()].map((x) => ({ ...x, baseline: r2(x.baseline), committed: r2(x.committed), invoiced: r2(x.invoiced), forecast: r2(Math.max(x.baseline, x.committed, x.invoiced)) }))
      .sort((a, b) => a.package.localeCompare(b.package));
    return { currency: 'LYD', packages, unassigned_invoiced: r2(unassigned), invoiced_by_region: [...byRegion.values()].map((g) => ({ ...g, invoiced: r2(g.invoiced) })), lines_without_price: noPrice };
  }
}
