/** FEAT-13 one price source rules (pure; SQL price_for mirrors them). */

export interface RateCard {
  id: string;
  item_code: string | null;
  warehouse_item_id: string | null;
  rate: number;
  currency: string;
  region: string | null;
  min_qty: number;
  valid_from: string;
  valid_to: string | null;
  contractor_party_id: string | null;
  state: string;
}

/** Most specific active card wins: supplier, then region, then min qty. */
export function priceFor(
  cards: RateCard[],
  query: {
    warehouse_item_id?: string | null;
    item_code?: string | null;
    supplier_party_id?: string | null;
    region?: string | null;
    date: string;
    qty: number;
  },
): RateCard | null {
  const eligible = cards.filter(
    (c) =>
      c.state === 'active' &&
      c.valid_from <= query.date &&
      (c.valid_to === null || c.valid_to >= query.date) &&
      c.min_qty <= query.qty &&
      ((query.warehouse_item_id && c.warehouse_item_id === query.warehouse_item_id) ||
        (query.item_code && c.item_code === query.item_code)),
  );
  eligible.sort((a, b) => {
    const score = (c: RateCard) =>
      (query.supplier_party_id && c.contractor_party_id === query.supplier_party_id ? 2 : 0) +
      (query.region && c.region === query.region ? 1 : 0);
    return score(b) - score(a) || b.min_qty - a.min_qty ||
      b.valid_from.localeCompare(a.valid_from);
  });
  return eligible[0] ?? null;
}

/** A PO line 10% over the card is flagged. */
export function poLineFlag(
  cardRate: number,
  enteredRate: number,
  tolerancePct = 10,
): { flagged: boolean; overPct: number } {
  const overPct = cardRate > 0 ? (100 * (enteredRate - cardRate)) / cardRate : 0;
  return { flagged: overPct > tolerancePct, overPct: Math.round(overPct * 100) / 100 };
}

/** Automatic purchase request unit prices come from the cards. */
export function autoPrUnitPrices(cards: RateCard[], date: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cards) {
    if (!c.item_code || c.state !== 'active') continue;
    if (c.valid_from > date || (c.valid_to !== null && c.valid_to < date)) continue;
    if (!(c.item_code in out)) out[c.item_code] = c.rate;
  }
  return out;
}

export const FINANCE_ROLE_DEFAULT = 'FIN_OFFICER';
