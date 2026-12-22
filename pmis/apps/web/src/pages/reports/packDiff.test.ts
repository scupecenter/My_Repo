import { describe, expect, it } from 'vitest';
import { formatPackChange, rankPackChanges } from './packDiff';

/** C1-9 (migration 10300): the pack archive orders changes biggest first. */
describe('packDiff', () => {
  it('orders by the size of the percent change and formats a change line', () => {
    const changes = [
      { path: 'progress_pct', before: 42, after: 48, change: 6, pct_change: 14.29, major: true },
      { path: 'kpis.done', before: 30, after: 45, change: 15, pct_change: 50, major: true },
      { path: 'notes', before: 0, after: 3, change: 3, pct_change: null, major: false },
    ];
    expect(rankPackChanges(changes).map((c) => c.path)).toEqual(['kpis.done', 'progress_pct', 'notes']);
    expect(formatPackChange(changes[0]!)).toBe('progress_pct: 42 → 48 (+14.29%) [major]');
    expect(formatPackChange(changes[2]!)).toBe('notes: 0 → 3 (n/a)');
  });
});
