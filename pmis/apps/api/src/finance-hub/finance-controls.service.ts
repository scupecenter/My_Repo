import { regionVisibility } from '../platform/region-visibility';
import { fileLimit } from '../file-limits/file-limits';
import { problems } from '../common/problem';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

interface MatchRow {
  order_id: string; po_wo_no: string | null; ordered_qty: number; received_qty: number | null; ordered_value: number; received_value: number | null; invoiced: number | null;
  flags: ('over_received' | 'invoiced_over_received' | 'invoiced_over_ordered')[];
}
interface DuplicateGroup { supplier: string; invoice_no: string; count: number; invoice_ids: string[] }
interface CustodyRow { custodian_user_id: string; name: string | null; open_advances: number; overdue_advances: number; oldest_days: number | null; open_balance: number | null }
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

  private vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    return regionVisibility(this.access, key, alias);
  }

  /**
   * 12730 (contractors/vendors portal): the same 3-way match, for the PO/WO
   * orders of one company only. The portal service has already proven the
   * orders belong to the caller's party, so the internal register-region
   * visibility does not apply; the comparison itself is this one logic.
   */
  async portalMatch(orderIds: string[]): Promise<FinanceControls['match']> {
    if (orderIds.length === 0) return { orders_checked: 0, flagged: 0, rows: [], truncated: false };
    const s = (await this.db.tx.$queryRaw<{ s: { match_tolerance_pct?: number } | null }[]>(
      Prisma.sql`SELECT ui_features_json() -> 'sections' -> 'finance_hub' AS s`))[0]?.s ?? null;
    const tol = typeof s?.match_tolerance_pct === 'number' && s.match_tolerance_pct >= 0 ? s.match_tolerance_pct : 5;
    const rows: MatchRow[] = [];
    let checked = 0;
    for (const id of [...new Set(orderIds)].slice(0, 200)) {
      const m = await this.match(tol, id, true);
      if (!m) continue;
      checked += m.orders_checked;
      rows.push(...m.rows);
    }
    return { orders_checked: checked, flagged: rows.length, rows, truncated: orderIds.length > 200 };
  }

  private async match(tol: number, only: string | null, portalScope = false): Promise<FinanceControls['match']> {
    const one = (col: string) => (only === null ? Prisma.sql`true` : Prisma.sql`${Prisma.raw(col)} = ${only}`);
    const bv = portalScope ? Prisma.sql`true` : await this.vis('contract_boq', 'r');
    const iv = portalScope ? Prisma.sql`true` : await this.vis('invoices', 'r');
    const wv = portalScope ? Prisma.sql`true` : await this.vis('warehouse', 'r');
    if (bv === null || iv === null) return null;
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
      if (flags.length) rows.push({ order_id: po, po_wo_no: no.get(po) ?? null, ordered_qty: o.qty, received_qty: wv === null ? null : receivedQty, ordered_value: round(o.value),
        received_value: wv === null ? null : round(receivedValue), invoiced: round(invoiced), flags });
    }
    rows.sort((a, b) => b.flags.length - a.flags.length || a.order_id.localeCompare(b.order_id));
    return { orders_checked: orders.size, flagged: rows.length, rows: rows.slice(0, fileLimit('finance_scan_max_rows')), truncated: rows.length > fileLimit('finance_scan_max_rows') };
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
