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
export interface FinanceHubSummary {
  advances: FinanceHubAdvances | null;
  invoices: FinanceHubInvoices | null;
}

/** One row of the outstanding-advances money tile (contract 0.15.1004, migration 0816): the money in the field of one custodian on one site. */
export interface FinanceHubOutstandingRow {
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
    const [advances, invoices] = await Promise.all([this.advances(s.settle_warn_days), this.invoices(s.aging_days)]);
    return { advances, invoices };
  }

  /** The finance_hub section of ui.features, with the seed as the fallback of each value. */
  private async settings(): Promise<{ settle_warn_days: number; aging_days: number[] }> {
    const rows = await this.db.tx.$queryRaw<{ s: { settle_warn_days?: number; aging_days?: number[] } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`);
    const s = rows[0]?.s ?? null;
    const raw = Array.isArray(s?.aging_days) ? s.aging_days.map(Number) : [];
    const aging = raw.length >= 2 && raw.length <= 6 && raw.every((n, i) => Number.isInteger(n) && n >= 1 && (i === 0 || n > raw[i - 1]!)) ? raw : DEFAULTS.aging_days;
    const warn = typeof s?.settle_warn_days === 'number' && s.settle_warn_days >= 1 ? s.settle_warn_days : DEFAULTS.settle_warn_days;
    return { settle_warn_days: warn, aging_days: aging };
  }

  /**
   * The outstanding-advances money tile (B4): the open advances grouped by custodian and site, read only. The counted rows
   * are the rows the register screen would show the caller (module and region visibility like the registers list, latest version only); each row's
   * amount covers only the advances whose amounts fin_amounts_visible() already shows the caller and is null when there is no such advance in the
   * row. Null rows = the financial_advances module is not the caller's.
   */

  /** The currency the register's rules promise (G-C4, 4203): read the seeded key; fall back to the LYD the API always returned. */
  private async registerCurrency(registerKey: 'invoices' | 'financial_advances'): Promise<string> {
    const row = (await this.db.tx.$queryRaw<{ c: string | null }[]>(
      Prisma.sql`SELECT rules ->> 'currency' AS c FROM register_definitions WHERE register_key = ${registerKey}`))[0];
    return row?.c ? row.c : 'LYD';
  }

  async outstanding(): Promise<FinanceHubOutstanding> {
    const regs = await this.access.regions('financial_advances', 'view');
    if (regs !== null && regs.length === 0) return { rows: null, currency: await this.registerCurrency('financial_advances') };
    const rows = await this.db.tx.$queryRaw<
      { custodian_user_id: string | null; custodian_name: string | null; site_id: string | null; site_code: string | null; site_name: string | null; site_name_ar: string | null; open_count: bigint; open_amount: string | null }[]
    >(Prisma.sql`SELECT custodian_user_id, custodian_name, site_id, site_code, site_name, site_name_ar, open_count, open_amount FROM finance_hub_outstanding()`);
    return {
      rows: rows.map((r) => ({ ...r, open_count: Number(r.open_count), open_amount: r.open_amount == null ? null : Number(r.open_amount) })),
      currency: await this.registerCurrency('financial_advances'),
    };
  }

  /** Latest-version rows of one register, with the region visibility of the register list screen. Null = the module is not the caller's. */
  private async advances(warnDays: number): Promise<FinanceHubAdvances | null> {
    const regs = await this.access.regions('financial_advances', 'view');
    if (regs !== null && regs.length === 0) return null;
    const rows = await this.db.tx.$queryRaw<{ open_count: bigint; overdue_count: bigint; open_amount: string | null }[]>(
      Prisma.sql`SELECT open_count, overdue_count, open_amount FROM finance_hub_advances(${warnDays}::int)`);
    const row = rows[0];
    return { open_count: Number(row?.open_count ?? 0), overdue_count: Number(row?.overdue_count ?? 0), open_amount: row?.open_amount == null ? null : Number(row.open_amount), currency: await this.registerCurrency('financial_advances') };
  }

  private async invoices(aging: number[]): Promise<FinanceHubInvoices | null> {
    const regs = await this.access.regions('invoices', 'view');
    if (regs !== null && regs.length === 0) return null;
    const vis = regs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${regs}::int[]))`;
    const rows = await this.db.tx.$queryRaw<{ state: string | null; cnt: bigint; age_days: number | null; overdue: bigint }[]>(Prisma.sql`
      SELECT r.data ->> 'invoice_state' AS state,
             count(*) FILTER (WHERE r.data ->> 'invoice_state' NOT IN ('Paid', 'Cancelled') OR r.data ->> 'invoice_state' IS NULL) AS cnt,
             public.cal_today() - nullif(r.data ->> 'received_date', '')::date AS age_days,
             count(*) FILTER (WHERE (r.data ->> 'invoice_state' NOT IN ('Paid', 'Cancelled') OR r.data ->> 'invoice_state' IS NULL)
                              AND nullif(r.data ->> 'due_date', '')::date < public.cal_today()) AS overdue
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${vis}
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
}
