import { describe, expect, it } from 'vitest';
import { progressByGroup, weekAxis, type ProgressUnit } from '../src/dashboard/dashboard-progress-groups.rules';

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
