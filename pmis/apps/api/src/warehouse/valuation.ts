import { Prisma } from '@prisma/client';
import type { DbService } from '../db/db.service';

/**
 * Warehouse valuation (migration 1497, contract 0.15.1497). Off by default (setting warehouse.valuation, read through wh_valuation_state).
 * The value is read, never stored: the weighted average unit cost of the posted receipt lines that carry a cost, times the stock on hand
 * (wh_stock_levels, the figure of Warehouse > Stock). An item with no costed receipt has no value (null), it is not counted as zero.
 */
export interface ValuationState {
  enabled: boolean;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}

export async function valuationState(db: DbService): Promise<ValuationState> {
  const rows = await db.tx.$queryRaw<{ r: ValuationState }[]>(Prisma.sql`SELECT wh_valuation_state() AS r`);
  return rows[0]!.r;
}

const AVG_COST = Prisma.sql`
  SELECT li.item_id, sum(li.qty * li.unit_cost) / nullif(sum(li.qty), 0) AS avg_cost
  FROM wh_movement_lines li JOIN wh_movements m ON m.id = li.movement_id
  WHERE m.kind = 'receipt' AND m.status = 'posted' AND li.unit_cost IS NOT NULL AND li.qty > 0
  GROUP BY li.item_id`;

/** Average unit cost per item, for the given items. */
export async function averageCosts(db: DbService, itemIds: string[]): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db.tx.$queryRaw<{ item_id: string; avg_cost: number }[]>(Prisma.sql`
    SELECT c.item_id::text AS item_id, c.avg_cost::float8 AS avg_cost FROM (${AVG_COST}) c WHERE c.item_id = ANY(${itemIds}::uuid[])`);
  return new Map(rows.map((r) => [r.item_id, r.avg_cost]));
}

/** A value in one currency. Stock values are summed per currency, never mixed (migration 2782: the receipt-line cost reads in the item's cost_currency, the org base currency when the item has none). */
export interface CurrencyTotal {
  currency: string;
  total_value: number;
}

/** Stock value of the whole central stock, and per item group, from the costed items only, summed per currency (never mixed). */
export async function stockValueTotals(db: DbService): Promise<{ byCurrency: CurrencyTotal[]; groups: Map<string, CurrencyTotal[]> }> {
  const rows = await db.tx.$queryRaw<{ grp: string; cur: string; v: number }[]>(Prisma.sql`
    SELECT i.item_group AS grp, coalesce(nullif(i.cost_currency, ''), currencies_json()->>'base') AS cur,
      sum(s.on_hand * c.avg_cost)::float8 AS v
    FROM warehouse_items i JOIN wh_stock_levels(NULL, NULL) s ON s.item_id = i.id JOIN (${AVG_COST}) c ON c.item_id = i.id
    GROUP BY i.item_group, 2 ORDER BY i.item_group, 2`);
  const byCurrency: CurrencyTotal[] = [];
  const groups = new Map<string, CurrencyTotal[]>();
  for (const r of rows) {
    const list = groups.get(r.grp) ?? [];
    list.push({ currency: r.cur, total_value: r.v });
    groups.set(r.grp, list);
    const tot = byCurrency.find((c) => c.currency === r.cur);
    if (tot) tot.total_value += r.v;
    else byCurrency.push({ currency: r.cur, total_value: r.v });
  }
  byCurrency.sort((a, b) => (a.currency < b.currency ? -1 : 1));
  return { byCurrency, groups };
}
