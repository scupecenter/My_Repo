import { describe, expect, it } from 'vitest';
import { formatPackChange, rankPackChanges, summarizePackDiff, type PackDiff } from '../src/reports/pmo-pack-versions.diff';
import { archiveQuerySchema, compareQuerySchema, recordPackVersionSchema } from '../src/reports/pmo-pack-versions.schema';

/** C1-9 (migration 10300): the version register and archive of scheduled PMO packs. Pure checks; the database functions are exercised by the migration itself. */
describe('pack version comparison', () => {
  const diff: PackDiff = {
    pack_key: 'weekly', version_a: 1, version_b: 2, as_of_a: '2026-12-07', as_of_b: '2026-12-14', major_threshold_pct: 10,
    changes: [
      { path: 'progress_pct', before: 42, after: 48, change: 6, pct_change: 14.29, major: true },
      { path: 'kpis.open_tasks', before: 120, after: 100, change: -20, pct_change: -16.67, major: true },
      { path: 'kpis.done', before: 30, after: 45, change: 15, pct_change: 50, major: true },
      { path: 'notes', before: 0, after: 3, change: 3, pct_change: null, major: false },
      { path: 'kpis.risks', before: 5, after: 5, change: 0, pct_change: 0, major: false },
    ],
  };

  it('orders by the size of the percent change, biggest first, and a change with no percent sorts last', () => {
    expect(rankPackChanges(diff.changes).map((c) => c.path)).toEqual(['kpis.done', 'kpis.open_tasks', 'progress_pct', 'kpis.risks', 'notes']);
  });

  it('counts the major changes and keeps the five biggest', () => {
    const s = summarizePackDiff(diff);
    expect(s.total).toBe(5);
    expect(s.major).toBe(3);
    expect(s.top).toHaveLength(5);
    expect(s.top[0]?.path).toBe('kpis.done');
  });

  it('formats a change line with its percent and its major mark', () => {
    expect(formatPackChange(diff.changes[0]!)).toBe('progress_pct: 42 → 48 (+14.29%) [major]');
    expect(formatPackChange(diff.changes[3]!)).toBe('notes: 0 → 3 (n/a)');
  });

  it('refuses an empty snapshot, a bad date and comparing a version with itself', () => {
    expect(() => recordPackVersionSchema.parse({ pack_key: 'weekly', as_of: '2026-12-14', snapshot: {} })).toThrow();
    expect(() => recordPackVersionSchema.parse({ pack_key: 'weekly', as_of: '14/12/2026', snapshot: { a: 1 } })).toThrow();
    expect(() => recordPackVersionSchema.parse({ pack_key: 'weekly', as_of: '2026-12-14', format: 'doc', snapshot: { a: 1 } })).toThrow();
    expect(compareQuerySchema.parse({ pack_key: 'weekly', a: '1', b: '2' })).toEqual({ pack_key: 'weekly', a: 1, b: 2 });
    expect(() => archiveQuerySchema.parse({ from: '2026-13-01' })).toThrow();
    expect(archiveQuerySchema.parse({ search: '  weekly ', limit: '10' })).toEqual({ search: 'weekly', limit: 10, offset: 0 });
  });
});
