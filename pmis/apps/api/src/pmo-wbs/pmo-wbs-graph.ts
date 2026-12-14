/**
 * WBS scheduling consumes the ONE dependency graph engine
 * (src/engines/graph.ts, carrier #4028): cycle detection, topological order,
 * the critical (longest duration+lag) chain and bounded impact are computed
 * there. The CPM working-day dates/float stay the domain layer in SQL
 * (pmo_wbs_cpm_calc) over this graph, per the #4028 handoff. This adapter
 * only shapes WBS nodes/dependencies into graph nodes/edges.
 * Merge order: #4028 before this carrier.
 */
import { analyseGraph, graphImpact, type DependencyType, type GraphEdge, type GraphNode } from "../engines/graph";

export interface WbsGraphNode { id: string; code: string; duration_days: number }
export interface WbsGraphEdge { id?: string; from_node_id: string; to_node_id: string; kind: string; lag_days: number }

const TYPES: readonly string[] = ["FS", "SS", "FF", "SF"];

export function wbsGraph(nodes: WbsGraphNode[], edges: WbsGraphEdge[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  return {
    nodes: nodes.map((n) => ({ id: n.id, duration: Math.max(0, n.duration_days ?? 0) })),
    edges: edges.map((e) => ({
      from: e.from_node_id,
      to: e.to_node_id,
      type: (TYPES.includes(e.kind) ? e.kind : "FS") as DependencyType,
      lag: e.lag_days,
    })),
  };
}

/** Analyse the WBS graph, answering codes (not only ids) for cycle/order/critical chain. */
export function analyseWbs(nodes: WbsGraphNode[], edges: WbsGraphEdge[]) {
  const g = wbsGraph(nodes, edges);
  const r = analyseGraph(g.nodes, g.edges);
  const code = new Map(nodes.map((n) => [n.id, n.code]));
  const codes = (ids: string[]) => ids.map((id) => code.get(id) ?? id);
  return {
    ok: r.ok,
    cycle: r.cycle,
    cycle_codes: r.cycle ? codes(r.cycle) : null,
    order: r.order,
    order_codes: codes(r.order),
    critical_path: r.criticalPath,
    critical_path_codes: codes(r.criticalPath),
    critical_length: r.criticalLength,
    errors: r.errors,
  };
}

/** The cycle a candidate dependency would close (codes), or null. Same from/to/kind replaces. */
export function wbsDependencyCycle(
  nodes: WbsGraphNode[],
  edges: WbsGraphEdge[],
  candidate: WbsGraphEdge,
): string[] | null {
  const rest = edges.filter(
    (e) => !(e.from_node_id === candidate.from_node_id && e.to_node_id === candidate.to_node_id && e.kind === candidate.kind),
  );
  return analyseWbs(nodes, [...rest, candidate]).cycle_codes;
}

/** Bounded downstream impact of one WBS node, with codes and depth. */
export function wbsImpact(nodes: WbsGraphNode[], edges: WbsGraphEdge[], from: string) {
  const g = wbsGraph(nodes, edges);
  const code = new Map(nodes.map((n) => [n.id, n.code]));
  return graphImpact(g.nodes, g.edges, from).map((x) => ({ id: x.id, code: code.get(x.id) ?? x.id, depth: x.depth }));
}
