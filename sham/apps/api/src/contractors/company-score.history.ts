/**
 * Company score history (K7, migration 1181): pure helpers, no database. A frozen row keeps what the K5 score said at the end of a month; the trend of a company is
 * the change of its total against the previous frozen month (up, down or flat; none when either month has no total).
 */
export interface HistoryRow {
  party_id: string; name: string; period: string; total: number | null; base: number | null; rank: number | null; rank_of: number | null;
  factors: unknown[]; adjustment: { points: number; reason: string } | null; frozen_at: string;
}
export type Direction = 'up' | 'down' | 'flat' | 'none';
export interface TrendRow extends HistoryRow { change: number | null; direction: Direction; previous_period: string | null }

/** Rows of one company, any order in, newest first out, each with the change against the month before it. */
export function withTrend(rows: HistoryRow[]): TrendRow[] {
  const sorted = [...rows].sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
  return sorted.map((r, i) => {
    const prev = sorted[i + 1];
    const change = prev && r.total !== null && prev.total !== null ? r.total - prev.total : null;
    const direction: Direction = change === null ? 'none' : change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
    return { ...r, change, direction, previous_period: prev?.period ?? null };
  });
}

/** The first day of a month as `YYYY-MM-01`, from `YYYY-MM`; null when it is not a month. */
export function monthStart(ym: string): string | null {
  return /^(20\d\d)-(0[1-9]|1[0-2])$/.test(ym) ? `${ym}-01` : null;
}
