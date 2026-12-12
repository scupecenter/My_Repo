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

export interface GraphNode { id: string; duration?: number }
export interface GraphEdge { from: string; to: string; type?: DependencyType; lag?: number }
export interface GraphResult {
  ok: boolean;
  /** The first cycle found, as a closed path (first id repeated at the end), or null. */
  cycle: string[] | null;
  /** Topological order (predecessors first); empty when cyclic. */
  order: string[];
  /** Longest path by summed duration (+lag); empty when cyclic or no durations. */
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

  // Kahn topological order, stable by input order.
  const indeg = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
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

  // Critical path: longest duration+lag chain in topological order.
  const dur = new Map(nodes.map((n) => [n.id, n.duration ?? 0]));
  const best = new Map<string, { len: number; prev: string | null }>();
  for (const id of order) best.set(id, { len: dur.get(id) ?? 0, prev: null });
  for (const id of order) {
    for (const e of out.get(id) ?? []) {
      const cand = (best.get(id)?.len ?? 0) + (e.lag ?? 0) + (dur.get(e.to) ?? 0);
      if (cand > (best.get(e.to)?.len ?? 0)) best.set(e.to, { len: cand, prev: id });
    }
  }
  let end: string | null = null;
  let criticalLength = 0;
  for (const id of order) {
    const len = best.get(id)?.len ?? 0;
    if (len > criticalLength) { criticalLength = len; end = id; }
  }
  const criticalPath: string[] = [];
  for (let cur = end; cur; cur = best.get(cur)?.prev ?? null) criticalPath.unshift(cur);
  return { ok: true, cycle: null, order, criticalPath, criticalLength, errors: [] };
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
