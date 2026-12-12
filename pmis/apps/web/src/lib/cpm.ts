/**
 * GAP2-03: the critical path method. A small, pure engine: tasks with a duration and predecessors (finish to start, with an optional lag in days),
 * a forward pass (earliest start and finish), a backward pass from a finish date (latest start and finish), the total float and the free float of
 * each task, the critical tasks (float at or below a limit) and the longest path. Day numbers are whole days. Nothing here is saved or sent anywhere.
 */
export interface CpmTask {
  id: string;
  /** Whole days, 0 or more. */
  duration: number;
  /** Ids this task waits for (finish to start). */
  preds: { id: string; lag?: number }[];
  /** A fixed start day (a task that has started or is dated): the earliest start is never before it. */
  notBefore?: number;
}
export interface CpmRow { id: string; es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean }
export interface CpmResult { ok: true; rows: Record<string, CpmRow>; order: string[]; finish: number; deadline: number; path: string[] }
export interface CpmCycle { ok: false; cycle: string[] }

/** Topological order; a cycle returns the ids that could not be ordered. */
export function topoOrder(tasks: CpmTask[]): { order: string[] } | { cycle: string[] } {
  const ids = new Set(tasks.map((t) => t.id));
  const indeg = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const t of tasks) { indeg.set(t.id, 0); next.set(t.id, []); }
  for (const t of tasks) for (const p of t.preds) {
    if (!ids.has(p.id)) continue;
    indeg.set(t.id, (indeg.get(t.id) ?? 0) + 1);
    next.get(p.id)!.push(t.id);
  }
  const queue = tasks.filter((t) => (indeg.get(t.id) ?? 0) === 0).map((t) => t.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const n of next.get(id) ?? []) {
      indeg.set(n, (indeg.get(n) ?? 0) - 1);
      if (indeg.get(n) === 0) queue.push(n);
    }
  }
  return order.length === tasks.length ? { order } : { cycle: tasks.map((t) => t.id).filter((id) => !order.includes(id)) };
}

/**
 * Forward and backward pass. `deadline` is the finish the plan must meet; omitted, it is the finish of the plan itself (the critical tasks then have a
 * float of 0). `criticalAt` is the float at or below which a task is critical (default 0). A predecessor id that is not a task is ignored.
 */
export function computeCpm(tasks: CpmTask[], opts: { deadline?: number; criticalAt?: number } = {}): CpmResult | CpmCycle {
  const topo = topoOrder(tasks);
  if ('cycle' in topo) return { ok: false, cycle: topo.cycle };
  const by = new Map(tasks.map((t) => [t.id, t]));
  const rows: Record<string, CpmRow> = {};
  const succ = new Map<string, { id: string; lag: number }[]>();
  for (const t of tasks) succ.set(t.id, []);
  for (const t of tasks) for (const p of t.preds) if (by.has(p.id)) succ.get(p.id)!.push({ id: t.id, lag: p.lag ?? 0 });
  const dur = (t: CpmTask) => Math.max(0, Math.trunc(t.duration));
  for (const id of topo.order) {
    const t = by.get(id)!;
    let es = t.notBefore ?? 0;
    for (const p of t.preds) { const r = rows[p.id]; if (r) es = Math.max(es, r.ef + (p.lag ?? 0)); }
    rows[id] = { id, es, ef: es + dur(t), ls: 0, lf: 0, totalFloat: 0, freeFloat: 0, critical: false };
  }
  const finish = tasks.length ? Math.max(...tasks.map((t) => rows[t.id]!.ef)) : 0;
  const deadline = opts.deadline ?? finish;
  const limit = opts.criticalAt ?? 0;
  for (const id of [...topo.order].reverse()) {
    const t = by.get(id)!;
    const r = rows[id]!;
    let lf = deadline;
    for (const s of succ.get(id) ?? []) lf = Math.min(lf, rows[s.id]!.ls - s.lag);
    r.lf = lf;
    r.ls = lf - dur(t);
    r.totalFloat = r.ls - r.es;
    let free = (succ.get(id) ?? []).length ? Infinity : deadline - r.ef;
    for (const s of succ.get(id) ?? []) free = Math.min(free, rows[s.id]!.es - s.lag - r.ef);
    r.freeFloat = Number.isFinite(free) ? free : 0;
    r.critical = r.totalFloat <= limit;
  }
  // the longest path: from the task that finishes last, back through the predecessor that sets its start
  const path: string[] = [];
  let cur = tasks.length ? tasks.reduce((a, b) => (rows[b.id]!.ef > rows[a.id]!.ef ? b : a)).id : '';
  while (cur) {
    path.unshift(cur);
    const t = by.get(cur)!;
    let pick = '';
    let best = -Infinity;
    for (const p of t.preds) { const r = rows[p.id]; if (r && r.ef + (p.lag ?? 0) > best) { best = r.ef + (p.lag ?? 0); pick = p.id; } }
    cur = pick && best >= rows[t.id]!.es ? pick : '';
  }
  return { ok: true, rows, order: topo.order, finish, deadline, path };
}
