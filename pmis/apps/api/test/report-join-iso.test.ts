import { describe, expect, it } from 'vitest';
import { joinRuns } from '../src/reports/report-join';
import type { ReportRun } from '../src/reports/reports.service';

/** ISO-GAPOPP-02 / ISO-DEEP-E-PROB-04: join contract — multi-column keys and the row-multiplication warning. */
const run = (rows: Record<string, unknown>[], cols: string[]): ReportRun => ({
  key: 'k', title_en: 'T', title_ar: 'ت', as_of: '2026-12-12T00:00:00Z', freshness: 'live',
  params: { region_id: null, from: null, to: null, company_id: null, owning_unit: null, custody_holder: null, group_by: 'region' as ReportRun['params']['group_by'] },
  columns: cols.map((code) => ({ code, label_en: code, label_ar: code, kind: 'text' as const })),
  rows, truncated: false, groups: [], totals: { count: rows.length, sums: {} },
  chart: { type: 'bar', series: [] },
  layout: { hash: 'test0001', view: 'table', columns: cols, orientation: 'landscape', paper: 'A4', show_totals: true, show_as_of: true, repeat_header: true, calculated: [], direction: 'ltr', numerals: 'western' },
  consistency: { screen: 'test0001', print: 'test0001', pdf: 'test0001', xlsx: 'test0001', csv: 'test0001', export: 'test0001', schedule: 'test0001' },
});

describe('report join (isolated-test fixes)', () => {
  it('multi-column join matches on every key pair', () => {
    const left = run([{ site: 'A', region: '1' }, { site: 'A', region: '2' }], ['site', 'region']);
    const right = run([{ site: 'a', region: '2', note: 'x' }], ['site', 'region', 'note']);
    const out = joinRuns(left, right, { source: 'src_x', left: 'site', right: 'site', keys: [{ left: 'region', right: 'region' }], type: 'inner' }, 5000);
    expect(out?.rows).toHaveLength(1);
    expect(out?.rows[0]?.r_note).toBe('x');
  });
  it('duplicated right keys warn instead of silently multiplying', () => {
    const left = run([{ site: 'A' }], ['site']);
    const right = run([{ site: 'A', note: 'x' }, { site: 'A', note: 'y' }], ['site', 'note']);
    const out = joinRuns(left, right, { source: 'src_x', left: 'site', right: 'site', type: 'left' }, 5000);
    expect(out?.rows).toHaveLength(2);
    expect(out?.warnings).toEqual(['join_row_multiplication:1']);
  });
});
