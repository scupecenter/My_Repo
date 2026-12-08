import type { components } from '@/api/schema';
import { computeCpm, type CpmTask } from './cpm';

type Node = components['schemas']['PipelineNode'];

export interface GanttRow { code: string; node: Node; baseline: number | null; planned: number | null; actual: number | null; /** the stage bar: from the date of the stage before it to this stage's own date (actual, else planned, else baseline); `days` is its length */ bar: { from: number; to: number; days: number } | null }
export interface GanttDep { from: string; to: string; fromDay: number; toDay: number; conflict: boolean }
export interface GanttCritical {
  /** Codes of the stages that can still move the finish date: every dated stage without an actual date, from the first one to the last. */
  codes: string[];
  /** The finish date (day number): the date of the last dated stage. */
  finish: number | null;
  /** The finish date the baselines give (the last baseline), and the days the finish sits after it (negative: ahead). */
  baselineFinish: number | null;
  varianceDays: number | null;
  /** Days each critical stage added to the delay on its own: its slip against baseline minus the slip of the stage before it. */
  added: Record<string, number>;
  /** The critical stage that added the most delay (more than 0), or null. */
  driver: string | null;
}
export interface GanttModel { rows: GanttRow[]; min: number; max: number; today: number | null; deps: GanttDep[]; critical: GanttCritical }

export interface StageLinkIn { from_code: string; to_code: string; dep_type?: 'FS' | 'SS' | 'FF' | 'SF'; lag_days?: number }
export interface GanttLink { from: string; to: string; fromDay: number | null; toDay: number | null; conflict: boolean }

/**
 * The stage links of the site (N-057, migration 2740) placed on the rows of the chart. A link whose two stages are both on the chart is kept; it is a
 * conflict when both are dated and the later stage sits before the earlier one. Display only: links change only through an approved Change Control record.
 */
export function linkModel(rows: GanttRow[], links: StageLinkIn[] | undefined): GanttLink[] {
  const by = new Map(rows.map((r) => [r.code, r]));
  const out: GanttLink[] = [];
  for (const l of links ?? []) {
    const a = by.get(l.from_code); const b = by.get(l.to_code);
    if (!a || !b) continue;
    const fa = rowDay(a); const fb = rowDay(b);
    out.push({ from: l.from_code, to: l.to_code, fromDay: fa, toDay: fb, conflict: fa !== null && fb !== null && fb < fa });
  }
  return out;
}

/** The date a row is drawn at for dependency lines: actual, else planned, else baseline. */
export const rowDay = (r: GanttRow): number | null => r.actual ?? r.planned ?? r.baseline;

const day = (d?: string | null): number | null => {
  if (!d) return null;
  const t = Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
};

/** Read-only timeline model from the pipeline dates the site endpoint already returns: baseline, planned and actual per stage (day numbers). Stages with no date are left out. */
export function buildGantt(pipeline: Node[] | undefined, todayIso?: string): GanttModel | null {
  const rows = (pipeline ?? [])
    .filter((n) => n.state !== 'na')
    .map((n) => ({ code: n.code, node: n, baseline: day(n.baseline_date), planned: day(n.planned_date), actual: day(n.actual_date), bar: null as GanttRow['bar'] }))
    .filter((r) => r.baseline !== null || r.planned !== null || r.actual !== null);
  if (!rows.length) return null;
  // the duration of a stage: the days from the stage before it (the latest dated one) to its own date; none for the first dated stage or when it is dated before the one it waits for
  let prev: number | null = null;
  for (const r of rows) {
    const d = rowDay(r);
    if (d !== null && prev !== null && d >= prev) r.bar = { from: prev, to: d, days: d - prev };
    if (d !== null) prev = d;
  }
  const today = day(todayIso);
  const all = rows.flatMap((r) => [r.baseline, r.planned, r.actual]).filter((x): x is number => x !== null);
  if (today !== null) all.push(today);
  // Dependencies follow the workflow order the site endpoint returns: each stage or gate waits for the one before it. A line is drawn only
  // between two dated rows, and it is a conflict when the later row sits before the earlier one.
  const deps: GanttDep[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const a = rows[i - 1]!; const b = rows[i]!;
    const fa = rowDay(a); const fb = rowDay(b);
    if (fa !== null && fb !== null) deps.push({ from: a.code, to: b.code, fromDay: fa, toDay: fb, conflict: fb < fa });
  }
  return { rows, min: Math.min(...all), max: Math.max(...all), today, deps, critical: criticalPath(rows) };
}

/**
 * The chain that sets the finish date. Stages wait for the one before (finish to start), so a stage already done (actual date) can no longer
 * move the finish, and every dated stage still open can. The slip of a stage is its date minus its baseline; what it added is its slip minus the
 * slip of the dated stage before it. Display only: nothing is saved and no date changes.
 */
export function criticalPath(rows: GanttRow[]): GanttCritical {
  const dated = rows.filter((r) => rowDay(r) !== null);
  const last = dated[dated.length - 1];
  const codes = dated.filter((r) => r.actual === null).map((r) => r.code);
  const finish = last ? rowDay(last) : null;
  const lastBase = [...rows].reverse().find((r) => r.baseline !== null)?.baseline ?? null;
  const added: Record<string, number> = {};
  let prevSlip = 0;
  for (const r of dated) {
    const d = rowDay(r)!;
    const slip = r.baseline !== null ? d - r.baseline : prevSlip;
    if (codes.includes(r.code)) added[r.code] = slip - prevSlip;
    prevSlip = slip;
  }
  let driver: string | null = null;
  let best = 0;
  for (const c of codes) if ((added[c] ?? 0) > best) { best = added[c]!; driver = c; }
  return { codes, finish, baselineFinish: lastBase, varianceDays: finish !== null && lastBase !== null ? finish - lastBase : null, added, driver };
}

/** Position 0..100 of a day on the model's span. */
export function pos(model: GanttModel, d: number): number {
  const span = Math.max(model.max - model.min, 1);
  return ((d - model.min) / span) * 100;
}

export interface WhatIf {
  code: string;
  delta: number;
  /** New day of every row that moves (the chosen stage and the open stages after it). */
  moved: Record<string, number>;
  /** The finish day after the move, the days it shifted, and the variance against the last baseline after the move. */
  finish: number | null;
  finishShift: number;
  varianceDays: number | null;
  /** Codes dated before the stage they wait for after the move (a new order conflict). */
  conflicts: string[];
}

/**
 * What if this stage moved by `delta` days? The stage and every open stage after it move by the same days (each keeps its own duration); a stage that
 * already has an actual date stays where it is and ends the push. Only a picture on the screen: nothing is saved and no date is changed.
 */
export function whatIf(model: GanttModel, code: string, delta: number): WhatIf | null {
  const i = model.rows.findIndex((r) => r.code === code);
  const start = model.rows[i];
  if (!start || rowDay(start) === null || start.actual !== null) return null;
  const moved: Record<string, number> = {};
  for (let k = i; k < model.rows.length; k += 1) {
    const r = model.rows[k]!;
    const d = rowDay(r);
    if (d === null) continue;
    if (r.actual !== null) break;
    moved[r.code] = d + delta;
  }
  const dayOf = (r: GanttRow): number | null => moved[r.code] ?? rowDay(r);
  const dated = model.rows.filter((r) => dayOf(r) !== null);
  const last = dated[dated.length - 1];
  const finish = last ? dayOf(last) : null;
  const conflicts: string[] = [];
  for (let k = 1; k < dated.length; k += 1) if (dayOf(dated[k]!)! < dayOf(dated[k - 1]!)!) conflicts.push(dated[k]!.code);
  const base = model.critical.baselineFinish;
  return {
    code, delta, moved, finish,
    finishShift: finish !== null && model.critical.finish !== null ? finish - model.critical.finish : 0,
    varianceDays: finish !== null && base !== null ? finish - base : null,
    conflicts,
  };
}

/** GAP2-03: the settings of the critical path method (ui.features, section cpm). */
export interface CpmSettings { enabled: boolean; show_float: boolean; near_days: number; deadline: 'baseline' | 'none'; deadline_offset_days: number; min_duration_days: number }
export const CPM_DEFAULTS: CpmSettings = { enabled: true, show_float: true, near_days: 5, deadline: 'baseline', deadline_offset_days: 0, min_duration_days: 0 };
export interface StageFloat { code: string; es: number; ef: number; totalFloat: number; freeFloat: number; state: 'critical' | 'near' | 'ok' }

/**
 * The float of every open dated stage, by the critical path method. The stages are the chain the site already has (each waits for the one before it).
 * A stage's duration is the days since the stage before it (at least `min_duration_days`); done stages are fixed in the past. The finish it is measured
 * against is the last baseline plus the offset (`deadline: baseline`), or the site's own finish (`deadline: none`, so a plain chain shows no float).
 * Negative float means the stage is already past the date it needed to meet. Display only; nothing is saved.
 */
export function stageFloats(model: GanttModel, cfg: CpmSettings = CPM_DEFAULTS, links?: StageLinkIn[]): Record<string, StageFloat> | null {
  const dated = model.rows.filter((r) => rowDay(r) !== null);
  if (!cfg.enabled || dated.length === 0) return null;
  const tasks: CpmTask[] = dated.map((r, i) => {
    const d = rowDay(r)!;
    const prev = i > 0 ? rowDay(dated[i - 1]!)! : d;
    return { id: r.code, duration: Math.max(cfg.min_duration_days, d - prev), preds: i > 0 ? [{ id: dated[i - 1]!.code }] : [], notBefore: i === 0 ? d - Math.max(cfg.min_duration_days, 0) : undefined };
  });
  // the drawn stage links (N-057, migration 2740) add their dependency: type FS / SS / FF / SF and a lag in days (negative is a lead); a link to or from an undated stage is ignored
  const byId = new Map(tasks.map((x) => [x.id, x]));
  for (const l of links ?? []) {
    const to = byId.get(l.to_code);
    if (!to || !byId.has(l.from_code) || l.from_code === l.to_code) continue;
    to.preds.push({ id: l.from_code, type: l.dep_type ?? 'FS', lag: l.lag_days ?? 0 });
  }
  const base = model.critical.baselineFinish;
  const deadline = cfg.deadline === 'baseline' && base !== null ? base + cfg.deadline_offset_days : undefined;
  const res = computeCpm(tasks, { deadline, criticalAt: 0 });
  if (!res.ok) return null;
  const out: Record<string, StageFloat> = {};
  for (const r of dated) {
    const x = res.rows[r.code]!;
    if (r.actual !== null) continue;
    out[r.code] = { code: r.code, es: x.es, ef: x.ef, totalFloat: x.totalFloat, freeFloat: x.freeFloat, state: x.totalFloat <= 0 ? 'critical' : x.totalFloat <= cfg.near_days ? 'near' : 'ok' };
  }
  return out;
}
