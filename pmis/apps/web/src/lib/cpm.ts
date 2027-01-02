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

export interface CpmTask {
  id: string;
  /** Whole days, 0 or more. */
  duration: number;
  /** Ids this task waits for (finish to start). */
  preds: { id: string; lag?: number }[];
  /** A fixed start day (a task that has started or is dated): the earliest start is never before it. */
  notBefore?: number;
}
interface CpmRow { id: string; es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean }
export interface CpmResult { ok: true; rows: Record<string, CpmRow>; order: string[]; finish: number; deadline: number; path: string[] }
export interface CpmCycle { ok: false; cycle: string[] }

/** Map tasks to the one graph engine: unknown predecessors are ignored, a repeated predecessor keeps its largest lag. */
function toGraph(tasks: CpmTask[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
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
  }
  return { ok: true, rows: sched.rows, order: sched.order, finish: sched.finish, deadline: sched.deadline, path: sched.path };
}
