import { describe, expect, it } from 'vitest';
import { applyRegSort, formatSort, parseSort, sortKeyOf, sortRankOf } from './registerSort';

describe('register grid sort (0.15.1373)', () => {
  it('parses and formats the URL value', () => {
    expect(parseSort('')).toEqual([]);
    expect(parseSort('state.asc,amount.desc')).toEqual([{ col: 'state', dir: 'asc' }, { col: 'amount', dir: 'desc' }]);
    expect(formatSort([{ col: 'state', dir: 'asc' }])).toBe('state.asc');
  });
  it('a plain pick replaces the list', () => {
    expect(applyRegSort([{ col: 'a', dir: 'asc' }, { col: 'b', dir: 'asc' }], 'c', 'desc', false)).toEqual([{ col: 'c', dir: 'desc' }]);
  });
  it('then by appends, flips a column already in the list and stops at 4', () => {
    const k = [{ col: 'a', dir: 'asc' as const }];
    expect(applyRegSort(k, 'b', 'desc', true)).toEqual([{ col: 'a', dir: 'asc' }, { col: 'b', dir: 'desc' }]);
    expect(applyRegSort(k, 'a', 'desc', true)).toEqual([{ col: 'a', dir: 'desc' }]);
    const four = ['a', 'b', 'c', 'd'].map((c) => ({ col: c, dir: 'asc' as const }));
    expect(applyRegSort(four, 'e', 'asc', true)).toHaveLength(4);
  });
  it('ranks columns and maps grid column ids to server keys', () => {
    expect(sortRankOf([{ col: 'state', dir: 'asc' }], 'state')).toBe(1);
    expect(sortRankOf([{ col: 'state', dir: 'asc' }], 'x')).toBe(0);
    expect(sortKeyOf('site')).toBe('site_code');
    expect(sortKeyOf('type')).toBe('record_type');
    expect(sortKeyOf('state')).toBe('state');
    expect(sortKeyOf('f:amount', 'number')).toBe('amount');
    expect(sortKeyOf('f:wait_days', 'computed')).toBe('wait_days'); // XL-6 e2: a computed column sorts and checklists like the number it stores
    expect(sortKeyOf('f:tags', 'list', true)).toBe('');
    expect(sortKeyOf('f:notes', 'long_text')).toBe('');
    expect(sortKeyOf('rowno')).toBe('');
    expect(sortKeyOf('ball')).toBe('');
  });
});
