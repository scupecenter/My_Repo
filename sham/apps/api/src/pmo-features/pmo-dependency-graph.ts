/**
 * Cross-project dependencies consume the ONE dependency graph engine
 * (src/engines/graph.ts, carrier #4028): cycle detection, topological order,
 * critical (longest lag) chain and bounded cross-project impact are computed
 * there, never re-derived here. This adapter only shapes project dependency
 * rows into graph nodes/edges. Callers pass permission-filtered edges (the
 * pmo_dependency_edges_json door), so a hidden project never leaks through
 * an impact list or a cycle path. Merge order: #4028 before this carrier.
 */
import { analyseGraph, graphImpact, type DependencyType, type GraphEdge, type GraphNode } from "../engines/graph";

export interface ProjectDependencyEdge {
  id?: string;
  source_project_id: string;
  target_project_id: string;
  link_type: string;
  lag_days: number;
  status?: string;
}

const TYPES: readonly string[] = ["FS", "SS", "FF", "SF"];

function dependencyGraph(edges: ProjectDependencyEdge[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const ids = new Set<string>();
  for (const e of edges) {
    ids.add(e.source_project_id);
    ids.add(e.target_project_id);
  }
  return {
    nodes: [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((id) => ({ id, duration: 0 })),
    edges: edges.map((e) => ({
      from: e.source_project_id,
      to: e.target_project_id,
      type: (TYPES.includes(e.link_type) ? e.link_type : "FS") as DependencyType,
      lag: e.lag_days,
    })),
  };
}

/** Analyse the active cross-project graph: cycle (closed path), order, critical lag chain. */
export function analyseDependencies(edges: ProjectDependencyEdge[]) {
  const g = dependencyGraph(edges.filter((e) => (e.status ?? "active") === "active"));
  return analyseGraph(g.nodes, g.edges);
}

/**
 * The cycle a candidate link would close, or null. The candidate replaces any
 * existing edge with the same id (an update), so re-saving a link never
 * reports itself.
 */
export function dependencyCycle(
  edges: ProjectDependencyEdge[],
  candidate: ProjectDependencyEdge,
): string[] | null {
  const rest = edges.filter((e) => (e.status ?? "active") === "active" && e.id !== candidate.id);
  const result = analyseDependencies([...rest, candidate]);
  return result.cycle;
}

/** Cross-project impact: every project reached downstream of `from`, with depth (bounded, cycle-safe). */
export function crossProjectImpact(
  edges: ProjectDependencyEdge[],
  from: string,
  direction: "downstream" | "upstream" = "downstream",
): Array<{ project_id: string; depth: number }> {
  const g = dependencyGraph(edges.filter((e) => (e.status ?? "active") === "active"));
  if (!g.nodes.some((n) => n.id === from)) g.nodes.push({ id: from, duration: 0 });
  return graphImpact(g.nodes, g.edges, from, direction).map((x) => ({ project_id: x.id, depth: x.depth }));
}
