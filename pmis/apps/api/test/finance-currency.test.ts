import { describe, expect, it } from 'vitest';
import { normalizeBaseCurrency, splitByCurrency } from '../src/finance-hub/finance-currency';

/**
 * Item 257: Finance Hub totals use the PMO finance base currency
 * (pmo.finance.base_currency), never a hard-coded code, and amounts in
 * another currency are never mixed into a base-currency total.
 */
describe('finance base currency (item 257)', () => {
  it('normalizes the setting and falls back to the shipped default only when malformed', () => {
    expect(normalizeBaseCurrency('usd')).toBe('USD');
    expect(normalizeBaseCurrency(' EUR ')).toBe('EUR');
    expect(normalizeBaseCurrency(null)).toBe('LYD');
    expect(normalizeBaseCurrency('bad!')).toBe('LYD');
    expect(normalizeBaseCurrency(42)).toBe('LYD');
  });

  it('sums only base-currency amounts into the base total', () => {
    expect(splitByCurrency([
      { amount: 10, currency: 'USD' },
      { amount: 5, currency: 'EUR' },
      { amount: 7, currency: null },
      { amount: 3, currency: 'eur' },
    ], 'USD')).toEqual({ base_total: 17, other_totals: { EUR: 8 } });
    expect(splitByCurrency([], 'LYD')).toEqual({ base_total: 0, other_totals: {} });
  });
});
