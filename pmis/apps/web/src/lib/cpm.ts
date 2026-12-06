/**
 * Full critical-path method (CPM) for the site timeline: dependency types
 * FS / SS / FF / SF with lag (negative lag is a lead), total and free float,
 * a working-day calendar (weekend days and holidays), baseline variance and
 * what-if delay analysis. Display and analysis only: nothing is saved and no
 * workflow date changes. Behaviour is governed by the `planning.cpm` setting
 * (migration 8107); the defaults below mirror the seeded setting.
 *
 * Time is counted in abstract day units from the project start (day 0). A
 * task occupies [earlyStart, earlyFinish) where earlyFinish = earlyStart +
 * durationDays, so a zero-duration milestone starts and finishes on one day.
 * With a working calendar the units are working days and `ordinalToDay`
 * maps them back to calendar day numbers (days since the epoch, UTC).
 */

export type CpmDepType = 'FS' | 'SS' | 'FF' | 'SF';

export interface CpmTask {
  code: string;
  /** Duration in day units (working days under a working calendar). Zero is a milestone. */
  durationDays: number;
  /** Earliest day the task may start (a constraint), in day units from the project start. */
  notBefore?: number;
  /** Baseline start / finish in day units, for variance reporting. */
  baselineStart?: number | null;
  baselineFinish?: number | null;
}

export interface CpmDep {
  from: string;
  to: string;
  type: CpmDepType;
  /** Lag in day units; negative is a lead. Defaults to 0. */
  lagDays?: number;
}

export interface CpmCalendar {
  /** Weekday numbers that are not worked, 0 = Sunday .. 6 = Saturday. */
  weekendDays: number[];
  /** Holiday calendar day numbers (days since the epoch, UTC). */
  holidays: number[];
}

export interface CpmSettings {
  enabled: boolean;
  /** When the timeline recomputes float: on every change, only on demand, or nightly. */
  recalculation: 'on_change' | 'manual' | 'nightly';
  calendar: 'working' | 'calendar';
  weekendDays: number[];
  /** Total float at or below this many days counts as (near-)critical. */
  nearCriticalFloatDays: number;
  showFloat: boolean;
  showBaselineVariance: boolean;
  allowWhatIf: boolean;
}

export const DEFAULT_CPM_SETTINGS: CpmSettings = {
  enabled: true,
  recalculation: 'on_change',
  calendar: 'working',
  weekendDays: [5, 6],
  nearCriticalFloatDays: 0,
  showFloat: true,
  showBaselineVariance: true,
  allowWhatIf: true,
};

/** Merge a stored (possibly partial or stale) setting over the defaults, dropping invalid values. */
export function normalizeCpmSettings(raw: unknown): CpmSettings {
  const d = DEFAULT_CPM_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d, weekendDays: [...d.weekendDays] };
  const r = raw as Record<string, unknown>;
  const weekend = Array.isArray(r.weekendDays)
    ? [...new Set(r.weekendDays.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6))]
    : [...d.weekendDays];
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    recalculation: r.recalculation === 'manual' || r.recalculation === 'nightly' ? r.recalculation : 'on_change',
    calendar: r.calendar === 'calendar' ? 'calendar' : 'working',
    weekendDays: weekend.length >= 7 ? [...d.weekendDays] : weekend,
    nearCriticalFloatDays:
      typeof r.nearCriticalFloatDays === 'number' && Number.isFinite(r.nearCriticalFloatDays)
        ? Math.max(0, Math.floor(r.nearCriticalFloatDays))
        : d.nearCriticalFloatDays,
    showFloat: typeof r.showFloat === 'boolean' ? r.showFloat : d.showFloat,
    showBaselineVariance: typeof r.showBaselineVariance === 'boolean' ? r.showBaselineVariance : d.showBaselineVariance,
    allowWhatIf: typeof r.allowWhatIf === 'boolean' ? r.allowWhatIf : d.allowWhatIf,
  };
}

export interface CpmRow {
  code: string;
  durationDays: number;
  earlyStart: number;
  earlyFinish: number;
  lateStart: number;
  lateFinish: number;
  /** Days the task may slip without moving the project finish. */
  totalFloat: number;
  /** Days the task may slip without moving any successor's early dates. */
  freeFloat: number;
  critical: boolean;
  /** Early finish minus baseline finish (positive: late), null without a baseline. */
  baselineVarianceDays: number | null;
}

export interface CpmResult {
  rows: CpmRow[];
  /** Project finish in day units (the latest early finish). */
  finish: number;
  /** Codes on the critical path, in dependency order. */
  criticalPath: string[];
  /** Codes forming a dependency cycle, when the network cannot be computed. */
  cycle: string[] | null;
}

const lag = (d: CpmDep): number => (typeof d.lagDays === 'number' && Number.isFinite(d.lagDays) ? d.lagDays : 0);

/** The earliest start a dependency imposes on its successor, given the predecessor's early dates. */
function imposedStart(dep: CpmDep, pred: { es: number; ef: number }, succDuration: number): number {
  const l = lag(dep);
  switch (dep.type) {
    case 'SS': return pred.es + l;
    case 'FF': return pred.ef + l - succDuration;
    case 'SF': return pred.es + l - succDuration;
    default: return pred.ef + l; // FS
  }
}

/** The latest finish a dependency allows its predecessor, given the successor's late dates. */
function imposedFinish(dep: CpmDep, succ: { ls: number; lf: number }, predDuration: number): number {
  const l = lag(dep);
  switch (dep.type) {
    case 'SS': return succ.ls - l + predDuration;
    case 'FF': return succ.lf - l;
    case 'SF': return succ.lf - l + predDuration;
    default: return succ.ls - l; // FS
  }
}

/** Slack a dependency leaves its predecessor at the early dates (for free float). */
function depSlack(dep: CpmDep, pred: { es: number; ef: number }, succ: { es: number; ef: number }): number {
  const l = lag(dep);
  switch (dep.type) {
    case 'SS': return succ.es - l - pred.es;
    case 'FF': return succ.ef - l - pred.ef;
    case 'SF': return succ.ef - l - pred.es;
    default: return succ.es - l - pred.ef; // FS
  }
}

/**
 * Forward and backward pass over the network. Dependencies naming unknown
 * codes and self-dependencies are ignored; a cycle is reported, not thrown,
 * so the timeline can show the plain bars instead of failing.
 */
export function computeCpm(tasks: CpmTask[], deps: CpmDep[], settings?: Partial<CpmSettings>): CpmResult {
  const nearCritical = settings?.nearCriticalFloatDays ?? DEFAULT_CPM_SETTINGS.nearCriticalFloatDays;
  const byCode = new Map<string, CpmTask>();
  for (const t of tasks) if (!byCode.has(t.code)) byCode.set(t.code, t);
  const clean = [...byCode.values()].map((t) => ({
    ...t,
    durationDays: Math.max(0, Math.floor(t.durationDays || 0)),
  }));
  const edges = deps.filter((d) => d.from !== d.to && byCode.has(d.from) && byCode.has(d.to));
  const succs = new Map<string, CpmDep[]>(clean.map((t) => [t.code, []]));
  const preds = new Map<string, CpmDep[]>(clean.map((t) => [t.code, []]));
  for (const e of edges) {
    succs.get(e.from)!.push(e);
    preds.get(e.to)!.push(e);
  }
  // Topological order (Kahn); whatever is left sits on a cycle.
  const indeg = new Map(clean.map((t) => [t.code, preds.get(t.code)!.length]));
  const queue = clean.filter((t) => indeg.get(t.code) === 0).map((t) => t.code);
  const order: string[] = [];
  while (queue.length) {
    const code = queue.shift()!;
    order.push(code);
    for (const e of succs.get(code)!) {
      const n = indeg.get(e.to)! - 1;
      indeg.set(e.to, n);
      if (n === 0) queue.push(e.to);
    }
  }
  if (order.length !== clean.length) {
    const inCycle = clean.map((t) => t.code).filter((c) => !order.includes(c));
    return { rows: [], finish: 0, criticalPath: [], cycle: inCycle };
  }
  const dur = new Map(clean.map((t) => [t.code, t.durationDays]));
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const code of order) {
    const t = byCode.get(code)!;
    let start = Math.max(0, t.notBefore ?? 0);
    for (const e of preds.get(code)!) {
      start = Math.max(start, imposedStart(e, { es: es.get(e.from)!, ef: ef.get(e.from)! }, dur.get(code)!));
    }
    es.set(code, start);
    ef.set(code, start + dur.get(code)!);
  }
  const finish = clean.length ? Math.max(...clean.map((t) => ef.get(t.code)!)) : 0;
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  for (const code of [...order].reverse()) {
    let lateFinish = finish;
    for (const e of succs.get(code)!) {
      lateFinish = Math.min(lateFinish, imposedFinish(e, { ls: ls.get(e.to)!, lf: lf.get(e.to)! }, dur.get(code)!));
    }
    lf.set(code, lateFinish);
    ls.set(code, lateFinish - dur.get(code)!);
  }
  const rows: CpmRow[] = clean.map((t) => {
    const totalFloat = ls.get(t.code)! - es.get(t.code)!;
    const outs = succs.get(t.code)!;
    const freeFloat = outs.length
      ? Math.min(...outs.map((e) => depSlack(e, { es: es.get(t.code)!, ef: ef.get(t.code)! }, { es: es.get(e.to)!, ef: ef.get(e.to)! })))
      : finish - ef.get(t.code)!;
    return {
      code: t.code,
      durationDays: t.durationDays,
      earlyStart: es.get(t.code)!,
      earlyFinish: ef.get(t.code)!,
      lateStart: ls.get(t.code)!,
      lateFinish: lf.get(t.code)!,
      totalFloat,
      freeFloat: Math.min(freeFloat, totalFloat),
      critical: totalFloat <= nearCritical,
      baselineVarianceDays: t.baselineFinish == null ? null : ef.get(t.code)! - t.baselineFinish,
    };
  });
  return {
    rows,
    finish,
    criticalPath: order.filter((c) => rows.find((r) => r.code === c)!.critical),
    cycle: null,
  };
}

export interface CpmWhatIf {
  code: string;
  deltaDays: number;
  finish: number;
  finishShift: number;
  /** Codes that became critical only because of the delay. */
  newlyCritical: string[];
  result: CpmResult;
}

/** What if this task took `deltaDays` longer (negative: shorter)? Analysis only; nothing is saved. */
export function whatIfDelay(tasks: CpmTask[], deps: CpmDep[], code: string, deltaDays: number, settings?: Partial<CpmSettings>): CpmWhatIf | null {
  if (!tasks.some((t) => t.code === code)) return null;
  const before = computeCpm(tasks, deps, settings);
  if (before.cycle) return null;
  const shifted = tasks.map((t) => (t.code === code ? { ...t, durationDays: Math.max(0, t.durationDays + deltaDays) } : t));
  const result = computeCpm(shifted, deps, settings);
  if (result.cycle) return null;
  const wasCritical = new Set(before.criticalPath);
  return {
    code,
    deltaDays,
    finish: result.finish,
    finishShift: result.finish - before.finish,
    newlyCritical: result.criticalPath.filter((c) => !wasCritical.has(c)),
    result,
  };
}

/** True when a calendar day number is worked under the calendar. */
export function isWorkingDay(day: number, cal: CpmCalendar): boolean {
  const weekday = new Date(day * 86_400_000).getUTCDay();
  return !cal.weekendDays.includes(weekday) && !cal.holidays.includes(day);
}

/**
 * The calendar day number `ordinal` working days after `startDay` (the start
 * day itself is ordinal 0 and is moved forward to a working day first).
 * Ordinal 0 with a calendar-day setting is handled by the caller.
 */
export function ordinalToDay(startDay: number, ordinal: number, cal: CpmCalendar): number {
  let day = startDay;
  while (!isWorkingDay(day, cal)) day += 1;
  let left = Math.max(0, Math.floor(ordinal));
  while (left > 0) {
    day += 1;
    if (isWorkingDay(day, cal)) left -= 1;
  }
  return day;
}

/** Working days from `startDay` to `day` (0 when `day` is not after the start). */
export function dayToOrdinal(startDay: number, day: number, cal: CpmCalendar): number {
  let cur = startDay;
  while (!isWorkingDay(cur, cal)) cur += 1;
  let n = 0;
  while (cur < day) {
    cur += 1;
    if (isWorkingDay(cur, cal)) n += 1;
  }
  return n;
}
