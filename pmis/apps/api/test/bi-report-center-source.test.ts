import { describe, expect, it } from 'vitest';
import { ReportCenterBiSource } from '../src/bi/bi-report-center.source';

/* Every BI dataset exposes a date column (Power BI incremental refresh). ReportsService is a stub. */

const lib = { items: [{ key: 'reg', group: 'g', title_en: 'R', title_ar: 'R' }, { key: 'ranking', group: 'g', title_en: 'K', title_ar: 'K' }] };
function source(columns: { code: string; label_en: string; kind: 'text' | 'number' | 'date' }[], rows: Record<string, unknown>[]) {
  const reports = { library: async () => lib, run: async () => ({ as_of: '2026-12-02T01:00:00.000Z', truncated: false, columns, rows }) };
  return new ReportCenterBiSource(reports as never);
}

describe('ReportCenterBiSource.read date column', () => {
  it('leaves a report that already has a date column as it is', async () => {
    const r = await source([{ code: 'created_at', label_en: 'Created', kind: 'date' }], [{ created_at: '2026-11-01' }]).read({} as never, 'reg', {});
    expect(r?.columns.map((c) => c.code)).toEqual(['created_at']);
    expect(r?.rows).toEqual([{ created_at: '2026-11-01' }]);
  });
  it('adds as_of_date (the day of the read) to a report with no date column', async () => {
    const r = await source([{ code: 'name', label_en: 'Company', kind: 'text' }], [{ name: 'A' }, { name: 'B' }]).read({} as never, 'ranking', {});
    expect(r?.columns.at(-1)).toEqual({ code: 'as_of_date', label_en: 'As of (date)', kind: 'date' });
    expect(r?.rows).toEqual([{ name: 'A', as_of_date: '2026-12-02' }, { name: 'B', as_of_date: '2026-12-02' }]);
  });
  it('still returns null for an unknown dataset', async () => {
    expect(await source([], []).read({} as never, 'nope', {})).toBeNull();
  });
});
