import { fileLimit } from '../file-limits/file-limits';
import { problems } from '../common/problem';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

export interface MatchRow {
  order_id: string; po_wo_no: string | null; ordered_qty: number; received_qty: number | null; ordered_value: number; received_value: number | null; invoiced: number | null;
  flags: ('over_received' | 'invoiced_over_received' | 'invoiced_over_ordered')[];
}
export interface InvoiceMatch {
  state: 'matched' | 'over_billed' | 'under_billed' | 'no_order' | 'no_baseline' | 'received_not_visible' | 'not_visible';
  /** warn: the match only shows. block: finance_hub.block_payment is on (it refuses saving Paid, as before). */
  mode: 'warn' | 'block'; tolerance_pct: number;
  order_id: string | null; po_wo_no: string | null; ordered_value: number | null; received_value: number | null; invoiced_before: number | null; this_invoice: number | null; over_billed_by: number | null;
}
export interface DuplicateGroup { supplier: string; invoice_no: string; count: number; invoice_ids: string[] }
export interface CustodyRow { custodian_user_id: string; name: string | null; open_advances: number; overdue_advances: number; oldest_days: number | null; open_balance: number | null }
export interface FinanceControls {
  tolerance_pct: number; grace_days: number; currency: string;
  match: { orders_checked: number; flagged: number; rows: MatchRow[]; truncated: boolean } | null;
  duplicates: { groups: number; rows: DuplicateGroup[]; truncated: boolean } | null;
  custody: { people: number; rows: CustodyRow[] } | null;
}

/**
 * GR-7, finance controls over the existing registers. Derived: no table and no flag stored. The match warns; refusing a Paid invoice is a separate switch, off by default (assertPaymentAllowed). Every part reads its registers with
 * the region visibility of their own screens and is null when the caller cannot view the register. (a) The 3-way match compares, per order, the quantity
 * of its Contract Quantities lines with the quantity of its posted warehouse receipts and the invoiced amount with the received and ordered values, beyond a
 * tolerance percent (finance_hub.match_tolerance_pct of ui.features). (b) The duplicate check groups invoices (not Cancelled) by supplier and invoice number.
 * (c) The custody report totals the open advances per custodian; the balance follows fin_amounts_visible (the rule of the advances screen), and an advance is
 * overdue after the grace days (finance_hub.settle_warn_days). Approval limits by amount are not part of it.
 */
@Injectable()
export class FinanceControlsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async controls(): Promise<FinanceControls> {
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number; settle_warn_days?: number } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const tol = typeof s?.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const grace = typeof s?.settle_warn_days === 'number' && s.settle_warn_days >= 1 ? s.settle_warn_days : 30;
    const [match, duplicates, custody] = await Promise.all([this.match(tol, null), this.duplicates(), this.custody(grace)]);
    return { tolerance_pct: tol, grace_days: grace, currency: 'LYD', match, duplicates, custody };
  }

  /**
   * The payment switch (finance_hub.block_payment of ui.features, default OFF). When it is on and the 3-way match flags the order an invoice bills, saving
   * that invoice as Paid is refused with a reason. Off, or no order on the invoice, or the match not readable by the caller: nothing is refused.
   */
  async assertPaymentAllowed(order: string | null | undefined): Promise<void> {
    if (!order) return;
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number; block_payment?: boolean } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    if (s?.block_payment !== true) return;
    const tol = typeof s.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const m = await this.match(tol, order);
    const row = m?.rows.find((r) => r.order_id === order);
    if (row) throw problems.validation([{ path: '/data/invoice_state', code: 'payment_blocked', message: `The 3-way match flags this order (${row.flags.join(', ')}). Fix the quantities or amounts, or ask an admin to switch the payment block off.` }]);
  }

  private async vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    const regs = await this.access.regions(key, 'view');
    if (regs !== null && regs.length === 0) return null;
    return regs === null ? Prisma.sql`true` : Prisma.sql`(${Prisma.raw(alias)}.is_global OR ${Prisma.raw(alias)}.region_id = ANY(${regs}::int[]))`;
  }

  /** Every order with its figures (flags empty when it is fine). `received_known` is false when the caller may not view the warehouse register. */
  private async figures(tol: number, only: string | null): Promise<{ rows: MatchRow[]; received_known: boolean } | null> {
    const one = (col: string) => (only === null ? Prisma.sql`true` : Prisma.sql`${Prisma.raw(col)} = ${only}`);
    const bRegs = await this.access.regions('contract_boq', 'view');
    const iRegs = await this.access.regions('invoices', 'view');
    const wRegs = await this.access.regions('warehouse', 'view');
    if ((bRegs !== null && bRegs.length === 0) || (iRegs !== null && iRegs.length === 0)) return null;
    const bv: Prisma.Sql = bRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${bRegs}::int[]))`;
    const iv: Prisma.Sql = iRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${iRegs}::int[]))`;
    const wv: Prisma.Sql | null = wRegs !== null && wRegs.length === 0 ? null : wRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${wRegs}::int[]))`;
    const lines = await this.db.tx.$queryRaw<{ po: string; item: string | null; qty: string; price: string | null }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_record_id' AS po, nullif(r.data ->> 'warehouse_item_id', '') AS item,
             coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0) AS qty, nullif(r.data ->> 'unit_price', '') AS price
      FROM public.register_records r
      WHERE r.register_key = 'contract_boq' AND ${bv} AND nullif(r.data ->> 'procurement_record_id', '') IS NOT NULL AND ${one("r.data ->> 'procurement_record_id'")}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`);
    const recv = wv === null ? [] : await this.db.tx.$queryRaw<{ po: string; item: string; qty: string }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_order_id' AS po, wl.item_id::text AS item, sum(wl.qty) AS qty
      FROM public.register_records r JOIN public.wh_movements m ON m.entity_id = r.entity_id AND m.status = 'posted' AND m.kind = 'receipt'
        JOIN public.wh_movement_lines wl ON wl.movement_id = m.id
      WHERE r.register_key = 'warehouse' AND ${wv} AND r.is_current AND r.state <> 'voided' AND r.record_type IN ('pl', 'open')
        AND nullif(r.data ->> 'procurement_order_id', '') IS NOT NULL AND ${one("r.data ->> 'procurement_order_id'")}
      GROUP BY 1, 2`);
    const invs = await this.db.tx.$queryRaw<{ po: string; amount: string }[]>(Prisma.sql`
      SELECT r.data ->> 'procurement_record_id' AS po, sum(coalesce(nullif(r.data ->> 'amount', '')::numeric, 0)) AS amount
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND nullif(r.data ->> 'procurement_record_id', '') IS NOT NULL AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled' AND ${one("r.data ->> 'procurement_record_id'")}
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1`);
    const k = 1 + tol / 100;
    const got = new Map(recv.map((x) => [`${x.po}|${x.item}`, Number(x.qty)]));
    const inv = new Map(invs.map((x) => [x.po, Number(x.amount)]));
    const orders = new Map<string, { qty: number; value: number; items: Map<string, { qty: number; price: number }> }>();
    for (const l of lines) {
      const o = orders.get(l.po) ?? { qty: 0, value: 0, items: new Map() };
      const qty = Number(l.qty), price = Number(l.price ?? 0);
      o.qty += qty; o.value += qty * price;
      if (l.item) { const it = o.items.get(l.item) ?? { qty: 0, price }; it.qty += qty; if (price > 0) it.price = price; o.items.set(l.item, it); }
      orders.set(l.po, o);
    }
    const poNos = orders.size === 0 ? [] : await this.db.tx.$queryRaw<{ id: string; po: string | null }[]>(Prisma.sql`
      SELECT r.entity_id::text AS id, r.data ->> 'po_wo_no' AS po FROM public.register_records r
      WHERE r.register_key = 'procurement' AND r.is_current AND r.entity_id::text = ANY(${[...orders.keys()]}::text[])`);
    const no = new Map(poNos.map((p) => [p.id, p.po]));
    const rows: MatchRow[] = [];
    for (const [po, o] of orders) {
      const flags: MatchRow['flags'] = [];
      let receivedQty = 0, receivedValue = 0, over = false;
      for (const [item, it] of o.items) {
        const g = got.get(`${po}|${item}`) ?? 0;
        receivedQty += g; receivedValue += g * it.price;
        if (g > it.qty * k) over = true;
      }
      if (over) flags.push('over_received');
      const invoiced = inv.has(po) ? inv.get(po)! : 0;
      if (wv !== null && invoiced > receivedValue * k && invoiced > 0) flags.push('invoiced_over_received');
      if (invoiced > o.value * k && invoiced > 0) flags.push('invoiced_over_ordered');
      rows.push({ order_id: po, po_wo_no: no.get(po) ?? null, ordered_qty: o.qty, received_qty: wv === null ? null : receivedQty, ordered_value: round(o.value),
        received_value: wv === null ? null : round(receivedValue), invoiced: round(invoiced), flags });
    }
    return { rows, received_known: wv !== null };
  }

  private async match(tol: number, only: string | null): Promise<FinanceControls['match']> {
    const f = await this.figures(tol, only);
    if (f === null) return null;
    const rows = f.rows.filter((r) => r.flags.length > 0);
    rows.sort((a, b) => b.flags.length - a.flags.length || a.order_id.localeCompare(b.order_id));
    return { orders_checked: f.rows.length, flagged: rows.length, rows: rows.slice(0, fileLimit('finance_scan_max_rows')), truncated: rows.length > fileLimit('finance_scan_max_rows') };
  }

  /**
   * I2 (rule over_receipt_block of the Invoices register, Settings > Register rules, OFF by default): refuses approving an invoice whose invoice-receipt match says over_billed beyond the tolerance.
   * Switch OFF: nothing is refused. A part the approver may not view makes the match a "not visible" state, which never refuses.
   */
  async assertApprovalAllowed(entityId: string, overrideReason?: string): Promise<void> {
    const on = (await this.db.tx.$queryRaw<{ b: boolean }[]>(Prisma.sql`SELECT coalesce((rules ->> 'over_receipt_block')::boolean, false) AS b FROM register_definitions WHERE register_key = 'invoices'`))[0]?.b === true;
    if (!on) return;
    const m = await this.invoiceMatch(entityId);
    if (m.state !== 'over_billed') return;
    if (overrideReason && overrideReason.trim() !== '') {
      // Q7: a manual override is kept, with its reason, in the audit log; the database refuses a caller who is not a System Admin or settings delegate
      await this.db.tx.$queryRaw(Prisma.sql`SELECT invoice_match_override_log(${entityId}::uuid, ${overrideReason}::text)`);
      return;
    }
    throw problems.validation([{ path: '/note', code: 'approval_blocked', message: `The total billed for this order is above what was received by ${m.over_billed_by ?? ''} (tolerance ${m.tolerance_pct}%). Fix the invoice, or a System Admin can approve with an override reason.` }]);
  }

  /**
   * I1: the invoice-receipt (3-way) match of ONE invoice, derived on read and never stored. It reuses the order figures of the controls above (order from its
   * Contract Quantities lines, received from posted warehouse receipts, invoiced from the invoices register), splits the invoiced amount into the other invoices of
   * the order and this one, and says whether the total billed is more than was received beyond the tolerance. The approver reads it inside the invoice form.
   * A part the caller may not view (contract_boq, warehouse, invoices) is null, never filled from another source. Nothing is refused here.
   */
  async invoiceMatch(entityId: string): Promise<InvoiceMatch> {
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number; block_payment?: boolean } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const tol = typeof s?.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const mode: InvoiceMatch['mode'] = s?.block_payment === true ? 'block' : 'warn';
    const iRegs = await this.access.regions('invoices', 'view');
    const iv: Prisma.Sql | null = iRegs !== null && iRegs.length === 0 ? null : iRegs === null ? Prisma.sql`true` : Prisma.sql`(r.is_global OR r.region_id = ANY(${iRegs}::int[]))`;
    const none = (state: InvoiceMatch['state'], order: string | null, thisAmount: number | null): InvoiceMatch => ({
      state, mode, tolerance_pct: tol, order_id: order, po_wo_no: null, ordered_value: null, received_value: null, invoiced_before: null, this_invoice: thisAmount, over_billed_by: null });
    if (iv === null) return none('not_visible', null, null);
    const cur = (await this.db.tx.$queryRaw<{ po: string | null; amount: string | null }[]>(Prisma.sql`
      SELECT nullif(r.data ->> 'procurement_record_id', '') AS po, nullif(r.data ->> 'amount', '') AS amount
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND r.entity_id = ${entityId}::uuid
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`))[0];
    if (!cur) return none('not_visible', null, null);
    const thisAmount = cur.amount === null ? 0 : Number(cur.amount);
    if (!cur.po) return none('no_order', null, thisAmount);
    const before = (await this.db.tx.$queryRaw<{ amount: string }[]>(Prisma.sql`
      SELECT sum(coalesce(nullif(r.data ->> 'amount', '')::numeric, 0)) AS amount
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND r.data ->> 'procurement_record_id' = ${cur.po} AND r.entity_id <> ${entityId}::uuid
        AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)`))[0];
    const invoicedBefore = Number(before?.amount ?? 0);
    const f = await this.figures(tol, cur.po);
    const row = f?.rows.find((x) => x.order_id === cur.po);
    const base: InvoiceMatch = { ...none('no_baseline', cur.po, thisAmount), invoiced_before: round(invoicedBefore), po_wo_no: row?.po_wo_no ?? null };
    if (!f || !row) return base;
    const total = invoicedBefore + thisAmount;
    const received = f.received_known ? row.received_value : null;
    const out: InvoiceMatch = { ...base, ordered_value: row.ordered_value, received_value: received };
    if (received === null) return { ...out, state: 'received_not_visible' };
    const k = 1 + tol / 100;
    if (total > received * k && total > 0) return { ...out, state: 'over_billed', over_billed_by: round(total - received) };
    if (received > total * k) return { ...out, state: 'under_billed' };
    return { ...out, state: 'matched' };
  }

  private async duplicates(): Promise<FinanceControls['duplicates']> {
    const iv = await this.vis('invoices', 'r');
    if (iv === null) return null;
    const rows = await this.db.tx.$queryRaw<{ supplier: string; invoice_no: string; n: number; ids: string[] }[]>(Prisma.sql`
      SELECT min(coalesce(nullif(btrim(r.data ->> 'supplier'), ''), r.data ->> 'supplier_party_id')) AS supplier, min(btrim(r.data ->> 'invoice_no')) AS invoice_no,
             count(*)::int AS n, array_agg(r.entity_id::text ORDER BY r.entity_id) AS ids
      FROM public.register_records r
      WHERE r.register_key = 'invoices' AND ${iv} AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled' AND nullif(btrim(r.data ->> 'invoice_no'), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY coalesce(nullif(r.data ->> 'supplier_party_id', ''), lower(btrim(r.data ->> 'supplier')), ''), lower(btrim(r.data ->> 'invoice_no'))
      HAVING count(*) > 1 ORDER BY count(*) DESC, 2 LIMIT ${fileLimit('finance_scan_max_rows') + 1}`);
    return { groups: rows.length, rows: rows.slice(0, fileLimit('finance_scan_max_rows')).map((r) => ({ supplier: r.supplier, invoice_no: r.invoice_no, count: r.n, invoice_ids: r.ids })), truncated: rows.length > fileLimit('finance_scan_max_rows') };
  }

  private async custody(grace: number): Promise<FinanceControls['custody']> {
    const av = await this.vis('financial_advances', 'r');
    if (av === null) return null;
    const rows = await this.db.tx.$queryRaw<{ uid: string; name: string | null; open: number; overdue: number; oldest: number | null; bal: string | null }[]>(Prisma.sql`
      SELECT r.data ->> 'custodian_user_id' AS uid, max(u.display_name) AS name, count(*)::int AS open,
             (count(*) FILTER (WHERE r.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress') AND nullif(r.data ->> 'disbursed_date', '')::date < public.cal_today() - ${grace}::int))::int AS overdue,
             (max(public.cal_today() - nullif(r.data ->> 'disbursed_date', '')::date) FILTER (WHERE r.data ->> 'advance_state' IN ('disbursed', 'settlement_in_progress')))::int AS oldest,
             (SELECT b.balance FROM public.finance_custody_balances() b WHERE b.custodian_user_id = max(r.data ->> 'custodian_user_id')) AS bal
      FROM public.register_records r LEFT JOIN public.users u ON u.id::text = r.data ->> 'custodian_user_id'
      WHERE r.register_key = 'financial_advances' AND r.record_type = 'advance' AND ${av} AND nullif(r.data ->> 'custodian_user_id', '') IS NOT NULL
        AND coalesce(r.data ->> 'advance_state', '') NOT IN ('settled', 'closed', 'cancelled')
        AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no)
      GROUP BY 1 ORDER BY 5 DESC NULLS LAST, 2`);
    return { people: rows.length, rows: rows.map((r) => ({ custodian_user_id: r.uid, name: r.name, open_advances: r.open, overdue_advances: r.overdue, oldest_days: r.oldest, open_balance: r.bal == null ? null : round(Number(r.bal)) })) };
  }
}

function round(n: number): number { return Math.round(n * 100) / 100; }
