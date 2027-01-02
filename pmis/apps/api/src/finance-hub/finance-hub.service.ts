import { z } from 'zod';
import { parse } from '../common/zod';
import { buildSchedule, invoiceWithinTolerance, periodsPerYear } from './site-leases';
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

  // FEAT-10/DOM-30 site leases and tower sharing (one legal lease record).
  // V14-02: property permission here and in the controller; the database
  // doors enforce the same permission in the site's region.
  async leases() {
    await this.access.requireRegions('property', 'view');
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.leases_json() AS j`);
    return r[0]!.j;
  }
  /** FEAT-10 write dispatch on POST /finance-hub/leases (see controller). */
  async leasePost(raw: unknown) {
    const b = parse(z.object({
      action: z.enum(['save', 'approve', 'renew', 'terminate', 'pay-line', 'sharing']).optional(),
    }).passthrough(), raw) as { action?: string; id?: unknown; line_id?: unknown;
      reason?: unknown; amount?: unknown };
    const { action, ...rest } = b;
    if (!action || action === 'save') return this.leaseSave(rest);
    if (action === 'sharing') return this.sharingSave(rest);
    if (action === 'pay-line') {
      const { line_id } = parse(z.object({ line_id: z.string().uuid() }).passthrough(), raw);
      return this.leaseLinePay(line_id, { reason: b.reason, amount: b.amount });
    }
    const { id } = parse(z.object({ id: z.string().uuid() }).passthrough(), raw);
    return this.leaseTransition(id, { action, reason: b.reason });
  }
  async leaseSave(raw: unknown) {
    await this.access.requireRegions('property', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      id: z.string().uuid().optional(), site_id: z.string().uuid(),
      contract_no: z.string().max(120).optional(), owner_name: z.string().trim().min(1).max(200),
      owner_party_id: z.string().uuid().optional(), owner_contact: z.string().max(200).optional(),
      owner_bank_name: z.string().max(200).optional(),
      owner_bank_account: z.string().max(80).optional(), owner_iban: z.string().max(40).optional(),
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lease_termination_notice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      rent_amount: z.number().positive().max(1_000_000_000_000),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      payment_frequency: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).default('quarterly'),
      escalation_type: z.enum(['fixed_pct', 'cpi', 'none']).default('fixed_pct'),
      escalation_pct: z.number().min(0).max(100).default(0),
    }).strict(), raw);
    const { reason, ...p } = b;
    const years = Math.max(1, Math.round(
      (Date.parse(b.end_date) - Date.parse(b.start_date)) / (365.25 * 86400000)));
    const preview = buildSchedule(b.rent_amount, b.payment_frequency, b.escalation_pct, years);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.site_lease_save(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return { ...(r[0]!.j as Record<string, unknown>),
      periods_per_year: periodsPerYear(b.payment_frequency), schedule_preview: preview };
  }
  // Merged transition door: approve (second person, generates the schedule),
  // renew and terminate on the one lease record, action in the body.
  async leaseTransition(id: string, raw: unknown) {
    const action = (raw as { action?: unknown } | null)?.action;
    await this.access.requireRegions('property', action === 'approve' ? 'approve' : 'edit');
    const b = parse(z.object({ action: z.enum(['approve', 'renew', 'terminate']),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const r = b.action === 'approve'
      ? await this.db.tx.$queryRaw<{ j: unknown }[]>(
        Prisma.sql`SELECT public.site_lease_approve(${id}::uuid, ${b.reason}::text) AS j`)
      : await this.db.tx.$queryRaw<{ j: unknown }[]>(
        Prisma.sql`SELECT public.site_lease_transition(${id}::uuid, ${b.action}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }
  async leaseLinePay(lineId: string, raw: unknown) {
    await this.access.requireRegions('property', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      amount: z.number().positive() }).strict(), raw);
    const check = await this.db.tx.$queryRaw<{ j: { agreed_amount: number;
      tolerance: number; within_tolerance: boolean } }[]>(
      Prisma.sql`SELECT public.lease_owner_invoice_check(${lineId}::uuid, ${b.amount}::numeric) AS j`);
    const within = invoiceWithinTolerance(Number(check[0]!.j.agreed_amount), b.amount,
      Number(check[0]!.j.tolerance) * 100 / Number(check[0]!.j.agreed_amount));
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.lease_line_pay(${lineId}::uuid, ${b.amount}::numeric, ${b.reason}::text) AS j`);
    return { ...(r[0]!.j as Record<string, unknown>),
      invoice_within_tolerance: within && check[0]!.j.within_tolerance };
  }
  async sharingSave(raw: unknown) {
    await this.access.requireRegions('property', 'edit');
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000),
      site_id: z.string().uuid(), party_id: z.string().uuid().optional(),
      party_name: z.string().trim().min(1).max(200), direction: z.enum(['in', 'out']),
      slots: z.number().int().min(0).optional(), load_limit_kg: z.number().positive().optional(),
      power_included: z.boolean().default(false), fee_amount: z.number().positive(),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
      payment_frequency: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']).default('annual'),
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).strict(), raw);
    const { reason, ...p } = b;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT public.sharing_agreement_save(${JSON.stringify(p)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }

}
