/**
 * DOM-25 RFQ, bids, comparison and award scoring: pure rules shared by
 * the panel and the tests. The SQL doors repeat every rule.
 */
export interface BidLine {
  party_id: string;
  item_text: string;
  qty: number;
  unit_price: number;
}

export function bidTotal(lines: BidLine[]): number {
  return lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
}

export function compareByBoqLine(lines: BidLine[]): Array<{
  item_text: string;
  lowest_price: number;
  average_price: number;
  prices: Array<{
    party_id: string; unit_price: number;
    is_lowest: boolean; is_outlier: boolean;
  }>;
}> {
  const by = new Map<string, BidLine[]>();
  for (const l of lines) {
    by.set(l.item_text, [...(by.get(l.item_text) ?? []), l]);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(
    ([item_text, rows]) => {
      const prices = rows.map((r) => r.unit_price);
      const lowest = Math.min(...prices);
      const average = prices.reduce((s, p) => s + p, 0) / prices.length;
      return {
        item_text,
        lowest_price: lowest,
        average_price: Math.round(average * 100) / 100,
        prices: rows
          .map((r) => ({
            party_id: r.party_id,
            unit_price: r.unit_price,
            is_lowest: r.unit_price === lowest,
            is_outlier: r.unit_price > 1.5 * average
              || r.unit_price < 0.5 * average,
          }))
          .sort((a, b) => a.unit_price - b.unit_price),
      };
    });
}

export function bidsSealed(
  closingDate: string,
  today: string,
  opened: boolean,
): boolean {
  return !opened || closingDate > today;
}

export function twoPersonOpening(openerOne: string, openerTwo: string): boolean {
  return Boolean(openerOne) && Boolean(openerTwo) && openerOne !== openerTwo;
}

export type MatchStatus = 'matched' | 'variance' | 'refused';

export function threeWayMatch(
  order: number,
  receipt: number,
  invoice: number,
  tolerancePct = 2,
): MatchStatus {
  if (invoice > order * (1 + tolerancePct / 100)) return 'refused';
  const band = order * tolerancePct / 100;
  return Math.abs(receipt - order) <= band
    && Math.abs(invoice - receipt) <= band
    ? 'matched'
    : 'variance';
}

export function weightedAwardScore(
  technical: number,
  priceScore: number,
  weights = { technical: 70, price: 30 },
): number {
  const total = weights.technical + weights.price;
  return Math.round(
    ((technical * weights.technical + priceScore * weights.price) / total)
      * 100) / 100;
}
