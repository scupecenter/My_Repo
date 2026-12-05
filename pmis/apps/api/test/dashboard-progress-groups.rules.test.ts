import { describe, expect, it } from 'vitest';
import { progressByGroup, varianceByGroup, weekAxis, type ProgressUnit } from '../src/dashboard/dashboard-progress-groups.rules';

const u = (g: string, site: string, ms: string, b: string | null, a: string | null): ProgressUnit => ({ group_key: g, site_id: site, milestone_code: ms, baseline_date: b, actual_date: a });

describe('progressByGroup', () => {
  it('computes planned and earned against the baselined units of each group', () => {
    const r = progressByGroup(
      [u('A', 's1', 'MS1', '2026-01-10', '2026-01-12'), u('A', 's1', 'MS2', '2026-02-10', null), u('B', 's2', 'MS1', '2026-01-10', '2026-01-09'), u('B', 's2', 'MS2', '2026-03-10', null)],
      {}, '2026-02-15',
    );
    const a = r.find((x) => x.group_key === 'A')!;
    const b = r.find((x) => x.group_key === 'B')!;
    expect(a.planned_pct).toBe(100);
    expect(a.earned_pct).toBe(50);
    expect(a.spi).toBe(0.5);
    expect(b.planned_pct).toBe(50);
    expect(b.earned_pct).toBe(50);
    expect(b.spi).toBe(1);
    expect(r[0]!.group_key).toBe('A'); // worst SPI first
  });
  it('leaves units without a baseline out and counts them', () => {
    const [g] = progressByGroup([u('A', 's1', 'MS1', '2026-01-10', '2026-01-10'), u('A', 's1', 'MS2', null, '2026-01-20')], {}, '2026-02-01');
    expect(g!.units).toBe(1);
    expect(g!.unbaselined).toBe(1);
    expect(g!.earned_pct).toBe(100);
  });
  it('uses the weights of the milestones', () => {
    const [g] = progressByGroup([u('A', 's1', 'MS1', '2026-01-10', '2026-01-10'), u('A', 's1', 'MS2', '2026-01-20', null)], { MS1: 3, MS2: 1 }, '2026-02-01');
    expect(g!.earned_pct).toBe(75);
  });
  it('answers null figures for a group with no baseline at all', () => {
    const [g] = progressByGroup([u('A', 's1', 'MS1', null, '2026-01-10')], {}, '2026-02-01');
    expect(g!.planned_pct).toBeNull();
    expect(g!.points).toEqual([]);
  });
  it('never plots after the reference date and ends the planned line at 100', () => {
    const [g] = progressByGroup([u('A', 's1', 'MS1', '2026-01-10', null)], {}, '2026-03-01');
    expect(g!.points.every((p) => p.date <= '2026-03-01')).toBe(true);
    expect(g!.points[g!.points.length - 1]!.planned_pct).toBe(100);
  });
});

describe('weekAxis', () => {
  it('starts on the Monday of the first week and ends on the last date', () => {
    const a = weekAxis('2026-01-14', '2026-02-01');
    expect(a[0]).toBe('2026-01-12');
    expect(a[a.length - 1]).toBe('2026-02-01');
  });
});

describe('varianceByGroup', () => {
  const v = (g: string, ms: string, b: string, a: string | null, wd: number | null) => ({ group_key: g, site_id: `${g}${ms}${b}`, milestone_code: ms, baseline_date: b, actual_date: a, wd });
  it('aggregates achieved variance and open overdue per group and milestone', () => {
    const r = varianceByGroup(
      [v('A', 'MS1', '2026-01-10', '2026-01-14', 2), v('A', 'MS1', '2026-01-10', '2026-01-08', -2), v('A', 'MS1', '2026-01-05', null, 30), v('A', 'MS1', '2026-06-05', null, null)],
      '2026-02-20',
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ units: 4, achieved: 2, on_time: 1, overdue_open: 1, avg_variance_wd: 0, max_overdue_wd: 30 });
  });
  it('keeps milestones in numeric order', () => {
    const r = varianceByGroup([v('A', 'MS10', '2026-01-10', null, null), v('A', 'MS2', '2026-01-10', null, null)], '2026-02-20');
    expect(r.map((x) => x.milestone_code)).toEqual(['MS2', 'MS10']);
  });
});


describe('R2-2 variance boundaries', () => {
  it('does not count a baseline due today as overdue and keeps unknown working days unavailable', () => {
    const result = varianceByGroup([
      { group_key: '', site_id: '1', milestone_code: 'MS1', baseline_date: '2026-02-20', actual_date: null, wd: null },
      { group_key: '', site_id: '2', milestone_code: 'MS1', baseline_date: '2026-02-19', actual_date: '2026-02-20', wd: null },
    ], '2026-02-20');
    expect(result[0]).toMatchObject({ units: 2, achieved: 1, on_time: 0, overdue_open: 0, avg_variance_wd: null, max_overdue_wd: null });
  });
});
