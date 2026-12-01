import { describe, expect, it } from 'vitest';
import { sortRunRows } from '../src/reports/report-layout';

/** Contract 0.15.1700: a run can be sorted by one column of the report; empty values last, stable, numbers as numbers. */
const run = {
  columns: [{ code: 'site_code', kind: 'text' }, { code: 'qty', kind: 'number' }],
  rows: [{ site_code: 'T-10', qty: 9 }, { site_code: 'T-2', qty: null }, { site_code: 'T-1', qty: 30 }, { site_code: 'T-3', qty: 9 }],
};
const codes = (r: { rows: Record<string, unknown>[] }) => r.rows.map((x) => x.site_code);

describe('report sort', () => {
  it('keeps the order when no column is given', () => {
    expect(sortRunRows(run, undefined, undefined)).toBe(run);
  });
  it('sorts text with the numeric collation, ascending by default and descending on request', () => {
    expect(codes(sortRunRows(run, 'site_code', undefined)!)).toEqual(['T-1', 'T-2', 'T-3', 'T-10']);
    expect(codes(sortRunRows(run, 'site_code', 'desc')!)).toEqual(['T-10', 'T-3', 'T-2', 'T-1']);
  });
  it('sorts numbers as numbers, empty values last in both directions, ties keep their order', () => {
    expect(codes(sortRunRows(run, 'qty', 'asc')!)).toEqual(['T-10', 'T-3', 'T-1', 'T-2']);
    expect(codes(sortRunRows(run, 'qty', 'desc')!)).toEqual(['T-1', 'T-10', 'T-3', 'T-2']);
  });
  it('answers null for a column the report does not have, and does not change the input', () => {
    expect(sortRunRows(run, 'nope', 'asc')).toBeNull();
    expect(codes(run)).toEqual(['T-10', 'T-2', 'T-1', 'T-3']);
  });
});
