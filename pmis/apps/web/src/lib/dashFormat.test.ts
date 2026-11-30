import { afterEach, describe, expect, it } from 'vitest';
import { fmtNum, fmtPct, setDashFormat } from './dashFormat';
import { setFormatPolicy } from './format';
import { num, pct } from '@/pages/dashboardBits';

describe('dashboard number format (DB-P12)', () => {
  afterEach(() => setDashFormat({ grouping: true, arabicDigits: false }));
  it('defaults to Western digits with a thousands separator', () => {
    expect(fmtNum(12345.67)).toBe('12,345.7');
    expect(num(1200)).toBe('1,200');
    expect(pct(12.34)).toBe('12.3%');
  });
  it('can drop the separator', () => {
    setDashFormat({ grouping: false, arabicDigits: false });
    expect(num(12345)).toBe('12345');
  });
  it('can use Arabic-Indic digits for numbers and percentages', () => {
    setDashFormat({ grouping: true, arabicDigits: true });
    expect(fmtNum(12)).toMatch(/^[٠-٩]+$/);
    expect(fmtPct(5)).toMatch(/^[٠-٩]+.?٪?%?$/);
  });
  it('keeps the dash for a missing value, not zero', () => {
    expect(num(null)).toBe('–');
    expect(num(0)).toBe('0');
  });
});

describe('not available is not zero (DB-P13)', () => {
  afterEach(() => setDashFormat({ grouping: true, arabicDigits: false }));
  it('keeps the dash by default and uses the word when the setting supplies it', () => {
    expect(num(null)).toBe('–');
    setDashFormat({ grouping: true, arabicDigits: false, na: 'n/a' });
    expect(num(null)).toBe('n/a');
    expect(pct(undefined)).toBe('n/a');
    expect(num(0)).toBe('0');
  });
});

describe('the one format policy reaches the dashboard (N-012)', () => {
  afterEach(() => { setFormatPolicy(undefined); setDashFormat({ grouping: true, arabicDigits: false }); });
  it('native digits in the format policy give Arabic-Indic digits to numbers and percentages', () => {
    expect(fmtNum(12)).toBe('12');
    setFormatPolicy({ digits: 'native' });
    expect(fmtNum(12)).toMatch(/^[٠-٩]+$/);
    expect(fmtPct(5)).toMatch(/[٠-٩]/);
  });
  it('Latin digits in the policy keep the dashboard setting as it was', () => {
    setFormatPolicy({ digits: 'latn' });
    expect(fmtNum(12)).toBe('12');
  });
});
