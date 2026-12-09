import { describe, expect, it } from 'vitest';
import { totalColCodes } from './registerTotals';

describe('totalColCodes (0.15.1376 + XL-6 e2)', () => {
  const fields = [
    { code: 'amount', type: 'number' },
    { code: 'price', type: 'currency' },
    { code: 'wait_days', type: 'computed' },
    { code: 'title', type: 'text' },
  ];
  it('picks the visible number-typed columns, a computed column included', () => {
    const cols = [{ id: 'rowno' }, { id: 'f:amount' }, { id: 'f:wait_days' }, { id: 'f:title' }, { id: 'f:gone' }];
    expect(totalColCodes(cols, fields)).toEqual(['amount', 'wait_days']);
  });
  it('an empty table totals nothing', () => {
    expect(totalColCodes([], fields)).toEqual([]);
  });
});
