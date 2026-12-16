/** The On-Air board of the regions (N-115): the pure part, so the streak rule is tested without a database. */
export type OnAirMonthRow = { region_id: number; month: string; n: number };

/** "2026-11" for a date or month string. */
export const monthOf = (d: string): string => d.slice(0, 7);

/** The month before "2026-01" is "2025-12". */
export function prevMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

/**
 * Streak: the months in a row, up to this month, in which the region took at least one site On-Air. A month with none that is still running does not
 * break it: it counts from last month until the month ends. Best is the longest run in the rows.
 */
export function streaks(months: Map<string, number>, thisMonth: string): { streak: number; best: number } {
  let m = (months.get(thisMonth) ?? 0) > 0 ? thisMonth : prevMonth(thisMonth);
  let streak = 0;
  while ((months.get(m) ?? 0) > 0) { streak += 1; m = prevMonth(m); }
  const keys = [...months.entries()].filter(([, n]) => n > 0).map(([k]) => k).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  let best = 0, run = 0, last: string | null = null;
  for (const k of keys) {
    run = last !== null && prevMonth(k) === last ? run + 1 : 1;
    best = Math.max(best, run); last = k;
  }
  return { streak, best };
}

export type OnAirRegion = { region_id: number; code: string; name_en: string; name_ar: string | null; sites: number; on_air_total: number };

/** Rank by this month, then the total, then the streak; a tie keeps the same rank (competition ranking). */
export function board(regions: OnAirRegion[], rows: OnAirMonthRow[], thisMonth: string) {
  const items = regions.map((r) => {
    const months = new Map<string, number>();
    for (const x of rows) if (x.region_id === r.region_id) months.set(x.month, (months.get(x.month) ?? 0) + x.n);
    const s = streaks(months, thisMonth);
    return {
      ...r,
      on_air_pct: r.sites > 0 ? Math.round((r.on_air_total / r.sites) * 1000) / 10 : null,
      this_month: months.get(thisMonth) ?? 0,
      last_month: months.get(prevMonth(thisMonth)) ?? 0,
      streak_months: s.streak,
      best_streak_months: s.best,
    };
  });
  items.sort((a, b) => b.this_month - a.this_month || b.on_air_total - a.on_air_total || b.streak_months - a.streak_months || a.region_id - b.region_id);
  let rank = 0;
  return items.map((x, i) => {
    const p = items[i - 1];
    if (!p || p.this_month !== x.this_month || p.on_air_total !== x.on_air_total || p.streak_months !== x.streak_months) rank = i + 1;
    return { rank, ...x };
  });
}
