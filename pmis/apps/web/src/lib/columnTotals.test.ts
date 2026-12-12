import { describe, expect, it } from 'vitest';
import { computeTotal, fmtTotal } from './columnTotals';

/** G3-3, must-have م-12: the totals functions the register totals row (G3-2) and the wide table share. */
describe('computeTotal', () => {
  it('totals the filled values only', () => {
    expect(computeTotal([2, null, 4, undefined], 'sum')).toBe(6);
    expect(computeTotal([2, null, 4], 'avg')).toBe(3);
    expect(computeTotal([2, null, 4], 'count')).toBe(2);
    expect(computeTotal([2, null, 4], 'min')).toBe(2);
    expect(computeTotal([2, null, 4], 'max')).toBe(4);
  });
  it('of nothing: sum 0, count 0, the rest null', () => {
    expect(computeTotal([], 'sum')).toBe(0);
    expect(computeTotal([null, undefined], 'count')).toBe(0);
    expect(computeTotal([], 'avg')).toBeNull();
    expect(computeTotal([], 'min')).toBeNull();
    expect(computeTotal([], 'max')).toBeNull();
  });
  it('ignores non-finite values', () => {
    expect(computeTotal([1, NaN, Infinity, 2], 'sum')).toBe(3);
  });
});

describe('fmtTotal', () => {
  it('a dash when there is no figure, up to 2 decimals otherwise', () => {
    expect(fmtTotal(null, 'en')).toBe('–');
    expect(fmtTotal(1234.567, 'en')).toBe('1,234.57');
    expect(fmtTotal(5, 'en')).toBe('5');
  });
});
