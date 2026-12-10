import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

export interface OrderFinanceRow {
  order_id: string; po_wo_no: string | null; supplier: string | null;
  budget: number | null; committed: number | null; invoiced: number | null; advances: number | null;
  spent: number | null; remaining: number | null; flags: ('committed_over_budget' | 'spent_over_committed' | 'no_order_value')[];
}
export interface OrderFinance { currency: string; orders: number; flagged: number; rows: OrderFinanceRow[]; truncated: boolean }
const MAX_ROWS = 200;
const NUM = (alias: string, col: string) => Prisma.sql`CASE WHEN ${Prisma.raw(alias)}.data ->> ${col} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (${Prisma.raw(alias)}.data ->> ${col})::numeric ELSE NULL END`;
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * FINAL-H1, the finance controller per order. Derived: no table, no flag. For each approved, current, not Cancelled order of the Procurement register it
 * puts side by side the budget (the Contract Quantities lines of the order, quantity times unit price), the committed value (po_value, 1054), the invoiced
 * amount (invoices not Cancelled that name the order) and the net advances (disbursed minus returned, approved advances that name the order). A column is
 * null when the caller cannot view its register (the order list needs Procurement). Another currency than the setting currency is not converted: the
 * order is listed with committed null.
 */
@Injectable()
export class FinanceOrdersService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async vis(key: string, alias: string): Promise<Prisma.Sql | null> {
    const regs = await this.access.regions(key, 'view');
    if (regs !== null && regs.length === 0) return null;
    return regs === null ? Prisma.sql`true` : Prisma.sql`(${Prisma.raw(alias)}.is_global OR ${Prisma.raw(alias)}.region_id = ANY(${regs}::int[]))`;
  }

  async orders(): Promise<OrderFinance | null> {
    const pv = await this.vis('procurement', 'p');
    if (pv === null) return null;
    const bv = await this.vis('contract_boq', 'r');
    const iv = await this.vis('invoices', 'r');
    const av = await this.vis('financial_advances', 'a');
    const currency = 'LYD';
    const orders = await this.db.tx.$queryRaw<{ id: string; po: string | null; supplier: string | null; value: unknown; cur: string | null }[]>(Prisma.sql`
      WITH latest AS (SELECT DISTINCT ON (p.entity_id) p.* FROM public.register_records p
        WHERE p.register_key = 'procurement' AND p.state = 'approved' AND ${pv} AND app_region_read(p.is_global, p.region_id) ORDER BY p.entity_id, p.version_no DESC)
      SELECT p.entity_id::text AS id, p.data ->> 'po_wo_no' AS po, nullif(p.data ->> 'supplier', '') AS supplier, ${NUM('p', 'po_value')} AS value, nullif(p.data ->> 'po_currency', '') AS cur
      FROM latest p WHERE coalesce(p.data ->> 'order_status', '') <> 'Cancelled' ORDER BY 2 NULLS LAST, 1 LIMIT 5000`);
    const ids = orders.map((o) => o.id);
    const budget = new Map<string, number>(), inv = new Map<string, number>(), adv = new Map<string, number>();
    if (ids.length > 0 && bv !== null) {
      const rows = await this.db.tx.$queryRaw<{ po: string; v: unknown }[]>(Prisma.sql`
        SELECT r.data ->> 'procurement_record_id' AS po, sum(coalesce(${NUM('r', 'contract_qty')}, 0) * coalesce(${NUM('r', 'unit_price')}, 0)) AS v
        FROM public.register_records r WHERE r.register_key = 'contract_boq' AND ${bv} AND r.data ->> 'procurement_record_id' = ANY(${ids}::text[])
          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) GROUP BY 1`);
      for (const r of rows) budget.set(r.po, Number(r.v));
    }
    if (ids.length > 0 && iv !== null) {
      const rows = await this.db.tx.$queryRaw<{ po: string; v: unknown }[]>(Prisma.sql`
        SELECT r.data ->> 'procurement_record_id' AS po, sum(coalesce(${NUM('r', 'amount')}, 0)) AS v
        FROM public.register_records r WHERE r.register_key = 'invoices' AND ${iv} AND r.data ->> 'procurement_record_id' = ANY(${ids}::text[])
          AND coalesce(r.data ->> 'invoice_state', '') <> 'Cancelled'
          AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no) GROUP BY 1`);
      for (const r of rows) inv.set(r.po, Number(r.v));
    }
    if (ids.length > 0 && av !== null) {
      const rows = await this.db.tx.$queryRaw<{ po: string; v: unknown }[]>(Prisma.sql`
        WITH latest AS (SELECT DISTINCT ON (a.entity_id) a.* FROM public.register_records a
          WHERE a.register_key = 'financial_advances' AND a.state = 'approved' AND ${av} ORDER BY a.entity_id, a.version_no DESC),
        adv AS (SELECT entity_id, data ->> 'procurement_record_id' AS po, coalesce(${NUM('a', 'disbursed_amount')}, 0) AS disbursed FROM latest a WHERE a.record_type = 'advance'
          AND a.data ->> 'procurement_record_id' = ANY(${ids}::text[])),
        ret AS (SELECT a.data ->> 'advance_id' AS advance_id, sum(coalesce(${NUM('a', 'returned_amount')}, 0)) AS returned FROM latest a WHERE a.record_type = 'settlement' GROUP BY 1)
        SELECT adv.po, sum(adv.disbursed - coalesce(ret.returned, 0)) AS v FROM adv LEFT JOIN ret ON ret.advance_id = adv.entity_id::text GROUP BY 1`);
      for (const r of rows) adv.set(r.po, Number(r.v));
    }
    const rows: OrderFinanceRow[] = orders.map((o) => {
      const own = !o.cur || o.cur === currency;
      const committed = o.value == null || !own ? null : Number(o.value);
      const invoiced = iv === null ? null : inv.get(o.id) ?? 0;
      const advances = av === null ? null : adv.get(o.id) ?? 0;
      const b = bv === null || !budget.has(o.id) || budget.get(o.id) === 0 ? null : budget.get(o.id)!;
      const spent = invoiced === null && advances === null ? null : (invoiced ?? 0) + (advances ?? 0);
      const flags: OrderFinanceRow['flags'] = [];
      if (committed === null) flags.push('no_order_value');
      if (committed !== null && b !== null && committed > b) flags.push('committed_over_budget');
      if (committed !== null && spent !== null && spent > committed) flags.push('spent_over_committed');
      return { order_id: o.id, po_wo_no: o.po, supplier: o.supplier, budget: b === null ? null : round(b), committed: committed === null ? null : round(committed),
        invoiced: invoiced === null ? null : round(invoiced), advances: advances === null ? null : round(advances), spent: spent === null ? null : round(spent),
        remaining: committed === null || spent === null ? null : round(committed - spent), flags };
    });
    const flagged = rows.filter((r) => r.flags.some((f) => f !== 'no_order_value'));
    flagged.sort((a, b) => b.flags.length - a.flags.length || (a.po_wo_no ?? '').localeCompare(b.po_wo_no ?? ''));
    const rest = rows.filter((r) => !flagged.includes(r));
    const all = [...flagged, ...rest];
    return { currency, orders: rows.length, flagged: flagged.length, rows: all.slice(0, MAX_ROWS), truncated: all.length > MAX_ROWS };
  }
}
