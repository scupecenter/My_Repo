/**
 * Earned Value arithmetic for the budget report (no database here, so it can be tested alone).
 * Progress = approved share of the milestone-counting tasks. Planned value (PV) = planned x the share of the schedule window that has passed, a straight
 * line between the earliest task start and the latest task finish (start = planned start, else actual start; finish = planned date, else due date).
 * EV = planned x progress. CPI = EV / actual cost. SPI = EV / PV. EAC = planned / CPI. VAC = planned - EAC.
 */
export interface EvTask {
  state: string;
  /** yyyy-mm-dd or null */
  start: string | null;
  finish: string | null;
  approved: string | null;
}

export interface EvSummary {
  progress_pct: number | null;
  pv: number | null;
  ev: number | null;
  cpi: number | null;
  spi: number | null;
  eac: number | null;
  vac: number | null;
  /** The schedule window PV used, or null when the tasks carry no usable dates. */
  start: string | null;
  finish: string | null;
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;
const DAY = 86_400_000;
const day = (s: string | null): number | null => {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const t = Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? Math.floor(t / DAY) : null;
};
const iso = (d: number): string => new Date(d * DAY).toISOString().slice(0, 10);
export const dayOf = (d: Date): number => Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY);

/** The window of a set of tasks, or null when it has no start, no finish or the finish is not after the start. */
export function window(tasks: EvTask[]): { s: number; f: number } | null {
  let s: number | null = null;
  let f: number | null = null;
  for (const t of tasks) {
    const a = day(t.start);
    const b = day(t.finish);
    if (a != null && (s == null || a < s)) s = a;
    if (b != null && (f == null || b > f)) f = b;
  }
  return s != null && f != null && f > s ? { s, f } : null;
}

/** Share of the window passed on `asOf` (a day number), 0 to 1; null without a window. */
export function scheduleShare(w: { s: number; f: number } | null, asOf: number): number | null {
  if (!w) return null;
  return Math.min(1, Math.max(0, (asOf - w.s) / (w.f - w.s)));
}

/** Approved share (0 to 1) of the tasks on `asOf`. An approved task without an approval date counts only from today on (`today` = the real day number). */
export function progressAt(tasks: EvTask[], asOf: number, today: number): number | null {
  if (tasks.length === 0) return null;
  let done = 0;
  for (const t of tasks) {
    if (t.state !== 'approved') continue;
    const a = day(t.approved);
    if (a == null ? asOf >= today : a <= asOf) done++;
  }
  return done / tasks.length;
}

export function summarize(planned: number, actual: number, tasks: EvTask[], today: number): EvSummary {
  const p = progressAt(tasks, today, today);
  const w = window(tasks);
  const sh = scheduleShare(w, today);
  const progress_pct = p == null ? null : Math.round(p * 1000) / 10;
  const ev = progress_pct == null ? null : round2((planned * progress_pct) / 100);
  const pv = sh == null ? null : round2(planned * sh);
  const cpi = ev == null || actual <= 0 ? null : Math.round((ev / actual) * 100) / 100;
  const spi = ev == null || pv == null || pv <= 0 ? null : Math.round((ev / pv) * 100) / 100;
  const eac = cpi == null || cpi <= 0 ? null : round2(planned / cpi);
  return { progress_pct, pv, ev, cpi, spi, eac, vac: eac == null ? null : round2(planned - eac), start: w ? iso(w.s) : null, finish: w ? iso(w.f) : null };
}

/** The last `months` month ends up to and including today (the last point is today), as { label yyyy-mm, day number }. */
export function monthPoints(today: number, months: number): { month: string; asOf: number }[] {
  const t = new Date(today * DAY);
  const out: { month: string; asOf: number }[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const first = Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1);
    const end = i === 0 ? today : Math.floor(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i + 1, 1) / DAY) - 1;
    out.push({ month: new Date(first).toISOString().slice(0, 7), asOf: end });
  }
  return out;
}
export const dayNumber = day;
