import { describe, expect, it } from 'vitest';
import { buildWatchlist, watchCsv, WATCH_DEFAULTS, type WatchCompliance, type WatchScore } from './contractorWatch';

const comp = (id: string, o: Partial<WatchCompliance> = {}): WatchCompliance => ({ party_id: id, status: 'ok', expired: 0, expiring: 0, missing: 0, valid: 3, ...o });
const sc = (id: string, total: number | null, late = 0, name = id): WatchScore => ({ party_id: id, name, total, flow: { late_tasks: late } });

describe('contractor watchlist', () => {
  it('lists only companies with a flag and sorts the worst first', () => {
    const rows = buildWatchlist([comp('a'), comp('b', { expired: 1 }), comp('c', { missing: 2 })], [sc('a', 90), sc('b', 80), sc('c', 50, 4)]);
    expect(rows.map((r) => r.party_id)).toEqual(['b', 'c']);
    expect(rows[0].flags).toEqual(['expired']);
    expect(rows[1].flags).toEqual(['missing', 'low_score', 'late_tasks']);
  });
  it('follows the settings', () => {
    const c = [comp('a', { expiring: 1, missing: 1 })];
    const s = [sc('a', 70, 5)];
    expect(buildWatchlist(c, s, { ...WATCH_DEFAULTS, include_expiring: false, include_missing: false, min_late_tasks: 0 })).toEqual([]);
    expect(buildWatchlist(c, s, { ...WATCH_DEFAULTS, min_score: 0, min_late_tasks: 6 }).map((r) => r.flags)).toEqual([['expiring', 'missing']]);
    expect(buildWatchlist(c, s, { ...WATCH_DEFAULTS, enabled: false })).toEqual([]);
    expect(buildWatchlist([comp('a')], [sc('a', 99)], { ...WATCH_DEFAULTS, show_ok: true })).toHaveLength(1);
  });
  it('a company without a score or without compliance still works', () => {
    const rows = buildWatchlist([comp('x', { expired: 2 })], [sc('y', 10, 0, 'Why')]);
    expect(rows.map((r) => [r.party_id, r.score])).toEqual([['x', null], ['y', 10]]);
  });
  it('writes a quoted CSV', () => {
    const rows = buildWatchlist([comp('a', { expired: 1 })], [sc('a', 40, 0, 'Acme "Co"')]);
    expect(watchCsv(rows, ['Company', 'Score']).split('\n')[1]).toContain('"Acme ""Co"""');
  });
});
