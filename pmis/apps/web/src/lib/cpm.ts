/**
 * GAP2-03: the critical path method view for the web Gantt. This is an
 * adapter, not a second engine: the one dependency graph engine
 * (apps/api/src/engines/graph.ts, the same code behind
 * POST /engines/graph/validate) does the topological order and the
 * forward/backward CPM pass; here tasks (finish-to-start predecessors with
 * an optional lag in whole days, an optional not-before day) are mapped to
 * its nodes/edges and its schedule rows are mapped back. Day numbers are
 * whole days. Nothing here is saved or sent anywhere.
 */
import { scheduleGraph, topologicalOrder, type GraphEdge, type GraphNode } from '../../../../packages/contracts/src/shared/graph';

/** Dependency type: FS finish to start (default), SS start to start, FF finish to finish, SF start to finish. */
export type CpmDepType = 'FS' | 'SS' | 'FF' | 'SF';
export interface CpmTask {
  id: string;
  /** Whole days, 0 or more. */
  duration: number;
  /** Ids this task waits for: finish to start unless `type` says otherwise (SS, FF, SF). `lag` is in days, negative is a lead. */
  preds: { id: string; lag?: number; type?: CpmDepType }[];
  /** A fixed start day (a task that has started or is dated): the earliest start is never before it. */
  notBefore?: number;
  /** The baseline finish day, for the variance report: the row then carries `baselineVarianceDays` (early finish minus baseline finish). */
  baselineFinish?: number | null;
}
interface CpmRow { id: string; es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean }
interface CpmResult { ok: true; rows: Record<string, CpmRow>; order: string[]; finish: number; deadline: number; path: string[] }
interface CpmCycle { ok: false; cycle: string[] }
export interface CpmRow { id: string; es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean; baselineVarianceDays: number | null }
export interface CpmResult { ok: true; rows: Record<string, CpmRow>; order: string[]; finish: number; deadline: number; path: string[] }
export interface CpmCycle { ok: false; cycle: string[] }

/** Map tasks to the one graph engine: unknown predecessors are ignored, a repeated predecessor keeps its largest lag. */
function toGraph(tasks: CpmTask[]): { nodes: GraphNode[]; edges: GraphEdge[] } {

type DepLike = { lag?: number; type?: CpmDepType };
const lagOf = (d: DepLike) => d.lag ?? 0;
/** The earliest start a dependency imposes on its successor, given the predecessor's early dates (the successor lasts `sd` days). */
function imposedStart(d: DepLike, pred: { es: number; ef: number }, sd: number): number {
  switch (d.type) {
    case 'SS': return pred.es + lagOf(d);
    case 'FF': return pred.ef + lagOf(d) - sd;
    case 'SF': return pred.es + lagOf(d) - sd;
    default: return pred.ef + lagOf(d);
  }
}
/** The latest finish a dependency allows its predecessor (lasting `pd` days), given the successor's late dates. */
function imposedFinish(d: DepLike, succ: { ls: number; lf: number }, _sd: number, pd: number): number {
    case 'SS': return succ.ls - lagOf(d) + pd;
    case 'FF': return succ.lf - lagOf(d);
    case 'SF': return succ.lf - lagOf(d) + pd;
    default: return succ.ls - lagOf(d);
/** The slack a dependency leaves its predecessor at the early dates (free float). */
function depSlack(d: DepLike, pred: { es: number; ef: number }, succ: { es: number; ef: number }): number {
    case 'SS': return succ.es - lagOf(d) - pred.es;
    case 'FF': return succ.ef - lagOf(d) - pred.ef;
    case 'SF': return succ.ef - lagOf(d) - pred.es;
    default: return succ.es - lagOf(d) - pred.ef;

/** Topological order; a cycle returns the ids that could not be ordered. */
export function topoOrder(tasks: CpmTask[]): { order: string[] } | { cycle: string[] } {
  const ids = new Set(tasks.map((t) => t.id));
  const nodes = tasks.map((t) => ({ id: t.id, duration: Math.max(0, Math.trunc(t.duration)), notBefore: t.notBefore }));
  const byPair = new Map<string, GraphEdge>();
  for (const t of tasks) for (const p of t.preds) {
    if (!ids.has(p.id)) continue;
    const k = `${p.id}->${t.id}`;
    const prev = byPair.get(k);
    if (!prev || (p.lag ?? 0) > (prev.lag ?? 0)) byPair.set(k, { from: p.id, to: t.id, type: 'FS', lag: p.lag ?? 0 });
  }
  return { nodes, edges: [...byPair.values()] };
}

/** Topological order; a cycle returns the ids that could not be ordered. */
export function topoOrder(tasks: CpmTask[]): { order: string[] } | { cycle: string[] } {
  const { nodes, edges } = toGraph(tasks);
  const { order, unordered } = topologicalOrder(nodes, edges);
  return unordered.length ? { cycle: unordered } : { order };
}

/**
 * Forward and backward pass. `deadline` is the finish the plan must meet; omitted, it is the finish of the plan itself (the critical tasks then have a
 * float of 0). `criticalAt` is the float at or below which a task is critical (default 0). A predecessor id that is not a task is ignored.
 */
export function computeCpm(tasks: CpmTask[], opts: { deadline?: number; criticalAt?: number } = {}): CpmResult | CpmCycle {
  const { nodes, edges } = toGraph(tasks);
  const sched = scheduleGraph(nodes, edges, opts);
  if (!sched) {
    const topo = topoOrder(tasks);
    return { ok: false, cycle: 'cycle' in topo ? topo.cycle : [] };
  const topo = topoOrder(tasks);
  if ('cycle' in topo) return { ok: false, cycle: topo.cycle };
  const by = new Map(tasks.map((t) => [t.id, t]));
  const rows: Record<string, CpmRow> = {};
  const succ = new Map<string, { id: string; lag: number; type: CpmDepType }[]>();
  for (const t of tasks) succ.set(t.id, []);
  for (const t of tasks) for (const p of t.preds) if (by.has(p.id)) succ.get(p.id)!.push({ id: t.id, lag: p.lag ?? 0, type: p.type ?? 'FS' });
  const dur = (t: CpmTask) => Math.max(0, Math.trunc(t.duration));
  for (const id of topo.order) {
    const t = by.get(id)!;
    let es = t.notBefore ?? 0;
    for (const p of t.preds) { const r = rows[p.id]; if (r) es = Math.max(es, imposedStart(p, r, dur(t))); }
    rows[id] = { id, es, ef: es + dur(t), ls: 0, lf: 0, totalFloat: 0, freeFloat: 0, critical: false, baselineVarianceDays: t.baselineFinish == null ? null : es + dur(t) - t.baselineFinish };
  }
  const finish = tasks.length ? Math.max(...tasks.map((t) => rows[t.id]!.ef)) : 0;
  const deadline = opts.deadline ?? finish;
  const limit = opts.criticalAt ?? 0;
  for (const id of [...topo.order].reverse()) {
    const r = rows[id]!;
    let lf = deadline;
    for (const s of succ.get(id) ?? []) lf = Math.min(lf, imposedFinish(s, rows[s.id]!, dur(by.get(s.id)!), dur(t)));
    r.lf = lf;
    r.ls = lf - dur(t);
    r.totalFloat = r.ls - r.es;
    let free = (succ.get(id) ?? []).length ? Infinity : deadline - r.ef;
    for (const s of succ.get(id) ?? []) free = Math.min(free, depSlack(s, r, rows[s.id]!));
    r.freeFloat = Number.isFinite(free) ? free : 0;
    r.critical = r.totalFloat <= limit;
  // the longest path: from the task that finishes last, back through the predecessor that sets its start
  const path: string[] = [];
  let cur = tasks.length ? tasks.reduce((a, b) => (rows[b.id]!.ef > rows[a.id]!.ef ? b : a)).id : '';
  while (cur) {
    path.unshift(cur);
    const t = by.get(cur)!;
    let pick = '';
    let best = -Infinity;
    for (const p of t.preds) { const r = rows[p.id]; const at = r ? imposedStart(p, r, dur(t)) : -Infinity; if (r && at > best) { best = at; pick = p.id; } }
    cur = pick && best >= rows[t.id]!.es ? pick : '';
  }
  return { ok: true, rows: sched.rows, order: sched.order, finish: sched.finish, deadline: sched.deadline, path: sched.path };
}

/** What if this task took `deltaDays` longer (negative: shorter)? Analysis only; nothing is saved. */
export interface CpmWhatIf { id: string; deltaDays: number; finish: number; finishShift: number; /** Ids that became critical only because of the delay. */ newlyCritical: string[]; result: CpmResult }
export function whatIfDelay(tasks: CpmTask[], id: string, deltaDays: number, opts: { deadline?: number; criticalAt?: number } = {}): CpmWhatIf | null {
  if (!tasks.some((t) => t.id === id)) return null;
  const before = computeCpm(tasks, opts);
  if (!before.ok) return null;
  const result = computeCpm(tasks.map((t) => (t.id === id ? { ...t, duration: Math.max(0, t.duration + deltaDays) } : t)), opts);
  if (!result.ok) return null;
  const was = new Set(Object.values(before.rows).filter((r) => r.critical).map((r) => r.id));
  return { id, deltaDays, finish: result.finish, finishShift: result.finish - before.finish, newlyCritical: result.order.filter((c) => result.rows[c]!.critical && !was.has(c)), result };
}

/** A working calendar: the weekday numbers that are not worked (0 = Sunday .. 6 = Saturday) and the holidays (day numbers since the epoch, UTC). */
export interface CpmCalendar { weekendDays: number[]; holidays: number[] }
/** True when a calendar day number (days since the epoch, UTC) is worked under the calendar. */
export function isWorkingDay(day: number, cal: CpmCalendar): boolean {
  return !cal.weekendDays.includes(new Date(day * 86_400_000).getUTCDay()) && !cal.holidays.includes(day);
}
/** The calendar day number `ordinal` working days after `startDay` (the start day is ordinal 0, moved forward to a working day first). */
export function ordinalToDay(startDay: number, ordinal: number, cal: CpmCalendar): number {
  let day = startDay;
  while (!isWorkingDay(day, cal)) day += 1;
  let left = Math.max(0, Math.floor(ordinal));
  while (left > 0) { day += 1; if (isWorkingDay(day, cal)) left -= 1; }
  return day;
}
/** Working days from `startDay` to `day` (0 when `day` is not after the start). */
export function dayToOrdinal(startDay: number, day: number, cal: CpmCalendar): number {
  let cur = startDay;
  while (!isWorkingDay(cur, cal)) cur += 1;
  let n = 0;
  while (cur < day) { cur += 1; if (isWorkingDay(cur, cal)) n += 1; }
  return n;
}
