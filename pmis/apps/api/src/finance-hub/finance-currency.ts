/**
 * Finance Hub currency (item 257, migration 12733): the one base currency is
 * the PMO finance setting `pmo.finance.base_currency`
 * (pmo07_finance_settings_json), never a hard-coded 'LYD'. 'LYD' remains only
 * the shipped default of that setting when it is unset or malformed. Amounts
 * whose record names another currency are never mixed into a base-currency
 * total: splitByCurrency separates them so callers can report them apart.
 */
export function normalizeBaseCurrency(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z]{3}$/.test(raw.trim())
    ? raw.trim().toUpperCase()
    : 'LYD';
}

export interface CurrencyAmount {
  amount: number;
  /** The record's own currency; null/absent means the base currency. */
  currency?: string | null;
}

export function splitByCurrency(
  rows: CurrencyAmount[],
  baseCurrency: string,
): { base_total: number; other_totals: Record<string, number> } {
  const base = normalizeBaseCurrency(baseCurrency);
  let baseTotal = 0;
  const other: Record<string, number> = {};
  for (const r of rows) {
    const cur = r.currency == null || r.currency === '' ? base : normalizeBaseCurrency(r.currency);
    if (cur === base) baseTotal += r.amount;
    else other[cur] = Math.round(((other[cur] ?? 0) + r.amount) * 100) / 100;
  }
  return { base_total: Math.round(baseTotal * 100) / 100, other_totals: other };
}
