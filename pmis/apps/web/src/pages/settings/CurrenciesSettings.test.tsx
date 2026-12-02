import { describe, expect, it } from 'vitest';
import { fmtMoney, setCurrencies, CURRENCY_DEFAULTS } from '@/lib/money';

describe('currencies registry (0.15.2775)', () => {
  it('without a list the format is the one used before', () => {
    setCurrencies(null);
    expect(fmtMoney(1234.5, 'en', 'LYD')).toMatch(/LYD/);
  });
  it('a listed currency uses its decimals and its own symbol and side', () => {
    setCurrencies({ base: 'LYD', list: [{ code: 'USD', symbol: '$', decimals: 2, active: true, symbol_after: false }, { code: 'EUR', symbol: '€', decimals: 0, active: true, symbol_after: true }, ...CURRENCY_DEFAULTS.list.slice(0, 1)] });
    expect(fmtMoney(1234.5, 'en', 'USD')).toBe('$ 1,234.5');
    expect(fmtMoney(1234, 'en', 'EUR')).toBe('1,234 €');
  });
  it('the base currency is the default', () => {
    setCurrencies({ base: 'USD', list: [{ code: 'USD', symbol: '', decimals: 2, active: true, symbol_after: false }] });
    expect(fmtMoney(5, 'en')).toMatch(/\$5/);
    setCurrencies(null);
  });
});
