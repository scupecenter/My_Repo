/**
 * Package I — the ONE dependency graph engine.
 *
 * Workflow register steps (#3758), WBS scheduling (#3873) and cross-project
 * dependencies (#3915, package D) each grew their own cycle check / impact
 * walk. This is the single vocabulary and algorithm set they consume:
 * typed edges FS/SS/FF/SF with lag (the #3722/#3873 vocabulary), cycle
 * detection that returns the offending path, topological order, bounded
 * impact (downstream/upstream), and the critical (longest) path over node
 * durations. Pure and deterministic: same input, same output, no database,
 * no permission widening — callers filter nodes by their own rights BEFORE
 * handing a graph here, so a hidden node never leaks through an impact list.
 */
export const DEPENDENCY_TYPES = ['FS', 'SS', 'FF', 'SF'] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];

export interface GraphNode { id: string; duration?: number; /** Earliest start floor (a started/dated task); default 0. */ notBefore?: number }
export interface GraphEdge { from: string; to: string; type?: DependencyType; lag?: number }
export interface GraphResult {
  ok: boolean;
  /** The first cycle found, as a closed path (first id repeated at the end), or null. */
  cycle: string[] | null;
  /** Topological order (predecessors first); empty when cyclic. */
  order: string[];
  /** Binding chain that sets the earliest finish under the typed-edge constraints; empty when cyclic. */
  criticalPath: string[];
  criticalLength: number;
  errors: string[];
}

export const GRAPH_LIMITS = { maxNodes: 500, maxEdges: 2000, maxImpactDepth: 50 } as const;

function adjacency(nodes: GraphNode[], edges: GraphEdge[]): Map<string, GraphEdge[]> {
  const out = new Map<string, GraphEdge[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) out.get(e.from)?.push(e);
  return out;
}

/** Kahn topological order, stable by input order; `unordered` names every node on or downstream of a cycle. */
export function topologicalOrder(nodes: GraphNode[], edges: GraphEdge[]): { order: string[]; unordered: string[] } {
  const out = adjacency(nodes, edges);
  const indeg = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const e of out.get(id) ?? []) {
      const d = (indeg.get(e.to) ?? 0) - 1;
      indeg.set(e.to, d);
      if (d === 0) queue.push(e.to);
    }
  }
  const done = new Set(order);
  return { order, unordered: nodes.map((n) => n.id).filter((id) => !done.has(id)) };
}

/** Validate shape and analyse. Unknown endpoints, self loops and duplicates are errors, never silently dropped. */
export function analyseGraph(nodes: GraphNode[], edges: GraphEdge[]): GraphResult {
  const errors: string[] = [];
  if (nodes.length > GRAPH_LIMITS.maxNodes) errors.push(`too_many_nodes:${nodes.length}`);
  if (edges.length > GRAPH_LIMITS.maxEdges) errors.push(`too_many_edges:${edges.length}`);
  const ids = new Set<string>();
  for (const n of nodes) {
    if (ids.has(n.id)) errors.push(`duplicate_node:${n.id}`);
    ids.add(n.id);
    if (n.duration !== undefined && (!Number.isFinite(n.duration) || n.duration < 0)) errors.push(`bad_duration:${n.id}`);
    if (n.notBefore !== undefined && !Number.isFinite(n.notBefore)) errors.push(`bad_not_before:${n.id}`);
  }
  const seenEdge = new Set<string>();
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) errors.push(`unknown_endpoint:${e.from}->${e.to}`);
    if (e.from === e.to) errors.push(`self_loop:${e.from}`);
    const k = `${e.from}->${e.to}:${e.type ?? 'FS'}`;
    if (seenEdge.has(k)) errors.push(`duplicate_edge:${k}`);
    seenEdge.add(k);
    if (e.lag !== undefined && (!Number.isFinite(e.lag) || Math.abs(e.lag) > 3650)) errors.push(`bad_lag:${k}`);
  }
  if (errors.length) return { ok: false, cycle: null, order: [], criticalPath: [], criticalLength: 0, errors };

  const out = adjacency(nodes, edges);
  // Cycle detection with path (iterative DFS, deterministic node order).
  const state = new Map<string, 'open' | 'done'>();
  let cycle: string[] | null = null;
  for (const start of nodes) {
    if (cycle || state.has(start.id)) continue;
    const stack: Array<{ id: string; next: number }> = [{ id: start.id, next: 0 }];
    const path = [start.id];
    state.set(start.id, 'open');
    while (stack.length && !cycle) {
      const top = stack[stack.length - 1]!;
      const outs = out.get(top.id) ?? [];
      if (top.next >= outs.length) {
        state.set(top.id, 'done');
        stack.pop();
        path.pop();
        continue;
      }
      const e = outs[top.next++]!;
      if (state.get(e.to) === 'open') {
        cycle = [...path.slice(path.indexOf(e.to)), e.to];
      } else if (!state.has(e.to)) {
        state.set(e.to, 'open');
        stack.push({ id: e.to, next: 0 });
        path.push(e.to);
      }
    }
  }
  if (cycle) return { ok: false, cycle, order: [], criticalPath: [], criticalLength: 0, errors: [] };

  const { order } = topologicalOrder(nodes, edges);

  const sched = scheduleInOrder(nodes, edges, order, {});
  return { ok: true, cycle: null, order, criticalPath: sched.path, criticalLength: sched.finish, errors: [] };
}

export interface GraphScheduleRow { id: string; es: number; ef: number; ls: number; lf: number; totalFloat: number; freeFloat: number; critical: boolean }
export interface GraphSchedule { rows: Record<string, GraphScheduleRow>; order: string[]; finish: number; deadline: number; path: string[] }

/**
 * The CPM schedule over the same typed edges — the one forward/backward pass
 * every consumer uses (the web Gantt float view is an adapter over this, not
 * a second engine). Earliest-start constraints, with lag L:
 *   FS: ES(to) >= EF(from) + L        SS: ES(to) >= ES(from) + L
 *   FF: EF(to) >= EF(from) + L        SF: EF(to) >= ES(from) + L
 * `deadline` defaults to the earliest finish; `criticalAt` is the total
 * float at or below which a node is critical (default 0). Returns null for
 * a cyclic or misshapen graph (analyseGraph names the cycle/errors).
 */
export function scheduleGraph(
  nodes: GraphNode[], edges: GraphEdge[],
  opts: { deadline?: number; criticalAt?: number } = {},
): GraphSchedule | null {
  const r = analyseGraph(nodes, edges);
  if (!r.ok) return null;
  return scheduleInOrder(nodes, edges, r.order, opts);
}

function scheduleInOrder(
  nodes: GraphNode[], edges: GraphEdge[], order: string[],
  opts: { deadline?: number; criticalAt?: number },
): GraphSchedule {
  const EPS = 1e-9;
  const dur = new Map(nodes.map((n) => [n.id, n.duration ?? 0]));
  const floor = new Map(nodes.map((n) => [n.id, n.notBefore ?? 0]));
  const out = adjacency(nodes, edges);
  const into = new Map<string, GraphEdge[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) into.get(e.to)?.push(e);
  // Forward pass: earliest start/finish under each typed constraint.
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  const esBound = (e: GraphEdge): number => {
    const lag = e.lag ?? 0;
    const fromEs = es.get(e.from) ?? 0;
    const fromEf = ef.get(e.from) ?? 0;
    switch (e.type ?? 'FS') {
      case 'SS': return fromEs + lag;
      case 'FF': return fromEf + lag - (dur.get(e.to) ?? 0);
      case 'SF': return fromEs + lag - (dur.get(e.to) ?? 0);
      default: return fromEf + lag; // FS
    }
  };
  for (const id of order) {
    let start = floor.get(id) ?? 0;
    for (const e of into.get(id) ?? []) start = Math.max(start, esBound(e));
    es.set(id, start);
    ef.set(id, start + (dur.get(id) ?? 0));
  }
  const finish = order.length ? Math.max(...order.map((id) => ef.get(id) ?? 0)) : 0;
  const deadline = opts.deadline ?? finish;
  const limit = opts.criticalAt ?? 0;
  // Backward pass: latest finish/start from the deadline, inverting each type.
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();
  for (const id of [...order].reverse()) {
    let latest = deadline;
    for (const e of out.get(id) ?? []) {
      const lag = e.lag ?? 0;
      const toLs = ls.get(e.to) ?? deadline;
      const toLf = lf.get(e.to) ?? deadline;
      const bound = (e.type ?? 'FS') === 'FS' ? toLs - lag
        : (e.type ?? 'FS') === 'SS' ? toLs - lag + (dur.get(id) ?? 0)
        : (e.type ?? 'FS') === 'FF' ? toLf - lag
        : toLf - lag + (dur.get(id) ?? 0); // SF
      latest = Math.min(latest, bound);
    }
    lf.set(id, latest);
    ls.set(id, latest - (dur.get(id) ?? 0));
  }
  const rows: Record<string, GraphScheduleRow> = {};
  for (const id of order) {
    const outs = out.get(id) ?? [];
    let free = outs.length ? Infinity : deadline - (ef.get(id) ?? 0);
    for (const e of outs) {
      const lag = e.lag ?? 0;
      const slack = (e.type ?? 'FS') === 'FS' ? (es.get(e.to) ?? 0) - lag - (ef.get(id) ?? 0)
        : (e.type ?? 'FS') === 'SS' ? (es.get(e.to) ?? 0) - lag - (es.get(id) ?? 0)
        : (e.type ?? 'FS') === 'FF' ? (ef.get(e.to) ?? 0) - lag - (ef.get(id) ?? 0)
        : (ef.get(e.to) ?? 0) - lag - (es.get(id) ?? 0); // SF
      free = Math.min(free, slack);
    }
    const totalFloat = (ls.get(id) ?? 0) - (es.get(id) ?? 0);
    rows[id] = {
      id, es: es.get(id) ?? 0, ef: ef.get(id) ?? 0,
      ls: ls.get(id) ?? 0, lf: lf.get(id) ?? 0,
      totalFloat, freeFloat: Number.isFinite(free) ? free : 0,
      critical: totalFloat <= limit + EPS,
    };
  }
  // Critical path: from a latest-finishing node (last in topological order
  // among ties, so a zero-duration/FF successor is included) back through
  // the predecessor whose constraint binds its earliest start.
  const path: string[] = [];
  let cur = '';
  for (const id of order) if ((ef.get(id) ?? 0) >= finish - EPS) cur = id;
  while (cur) {
    path.unshift(cur);
    let pick = '';
    let best = -Infinity;
    for (const e of into.get(cur) ?? []) {
      const bound = esBound(e);
      if (bound > best) { best = bound; pick = e.from; }
    }
    cur = pick && best >= (es.get(cur) ?? 0) - EPS ? pick : '';
  }
  return { rows, order, finish, deadline, path };
}

/** Bounded impact walk: everything reachable downstream (or upstream), depth-capped, cycle-safe. */
export function graphImpact(
  nodes: GraphNode[], edges: GraphEdge[], from: string,
  direction: 'downstream' | 'upstream' = 'downstream',
  maxDepth: number = GRAPH_LIMITS.maxImpactDepth,
): Array<{ id: string; depth: number }> {
  const cap = Math.max(1, Math.min(maxDepth, GRAPH_LIMITS.maxImpactDepth));
  const adj = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    const [a, b] = direction === 'downstream' ? [e.from, e.to] : [e.to, e.from];
    adj.get(a)?.push(b);
  }
  const seen = new Map<string, number>([[from, 0]]);
  let frontier = [from];
  for (let depth = 1; depth <= cap && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const to of adj.get(id) ?? []) {
        if (!seen.has(to)) { seen.set(to, depth); next.push(to); }
      }
    }
    frontier = next;
  }
  seen.delete(from);
  return [...seen.entries()].map(([id, depth]) => ({ id, depth })).sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id));
}
