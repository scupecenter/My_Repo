import { describe, expect, it } from 'vitest';
import { board, prevMonth, streaks } from '../src/dashboard/on-air-board.rules';

describe('On-Air board rules (N-115)', () => {
  it('steps back over the year end', () => {
    expect(prevMonth('2026-01')).toBe('2025-12');
    expect(prevMonth('2026-11')).toBe('2026-10');
  });

  it('counts the months in a row; a running month with none does not break the streak, an earlier gap does', () => {
    const m = (a: Record<string, number>) => new Map(Object.entries(a));
    expect(streaks(m({ '2026-09': 1, '2026-10': 2, '2026-11': 1 }), '2026-11')).toEqual({ streak: 3, best: 3 });
    expect(streaks(m({ '2026-09': 1, '2026-10': 2 }), '2026-11')).toEqual({ streak: 2, best: 2 });
    expect(streaks(m({ '2026-08': 1, '2026-10': 2 }), '2026-11')).toEqual({ streak: 1, best: 1 });
    expect(streaks(m({}), '2026-11')).toEqual({ streak: 0, best: 0 });
    expect(streaks(m({ '2026-01': 1, '2026-02': 1, '2026-03': 1, '2026-06': 1 }), '2026-11')).toEqual({ streak: 0, best: 3 });
  });

  it('ranks by this month, then the total, then the streak; equal regions share a rank', () => {
    const r = (id: number, total: number) => ({ region_id: id, code: `R${id}`, name_en: `R${id}`, name_ar: null, sites: 10, on_air_total: total });
    const out = board([r(1, 5), r(2, 5), r(3, 9)], [{ region_id: 1, month: '2026-11', n: 2 }, { region_id: 2, month: '2026-11', n: 2 }, { region_id: 3, month: '2026-10', n: 1 }], '2026-11');
    expect(out.map((x) => [x.region_id, x.rank])).toEqual([[1, 1], [2, 1], [3, 3]]);
    expect(out[0]).toMatchObject({ this_month: 2, last_month: 0, streak_months: 1, on_air_pct: 50 });
  });
});
