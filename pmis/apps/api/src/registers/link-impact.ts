/**
 * L-A6: the impact of a record along the register links. Pure walk: `related(register, entity)` is the existing record_related() reader (rights and
 * row-level security already applied by the database), so a record the caller may not read is never reached and never counted.
 * direction 'from' = the records that name this one, then the ones that name those (what a change or delay here can touch); 'to' = what this record names.
 */
export interface RelatedGroupRow {
  direction: 'to' | 'from';
  register_key: string;
  field: string;
  items: { entity_id: string; record_id: string; record_type?: string; state: string; site_id?: string; title: string }[];
}
export interface ImpactNode {
  register_key: string; entity_id: string; record_id: string; title: string; state: string; site_id: string | null;
  depth: number; via_field: string; parent_entity_id: string;
}
export const IMPACT_MAX_DEPTH = 3;
export const IMPACT_MAX_NODES = 100;

export async function walkImpact(
  root: { register_key: string; entity_id: string },
  direction: 'to' | 'from',
  depth: number,
  related: (register: string, entity: string) => Promise<RelatedGroupRow[]>,
): Promise<{ nodes: ImpactNode[]; truncated: boolean }> {
  const maxDepth = Math.min(Math.max(depth, 1), IMPACT_MAX_DEPTH);
  const seen = new Set<string>([root.entity_id]);
  const nodes: ImpactNode[] = [];
  let frontier: { register_key: string; entity_id: string }[] = [root];
  let truncated = false;
  for (let d = 1; d <= maxDepth && frontier.length > 0 && !truncated; d += 1) {
    const next: { register_key: string; entity_id: string }[] = [];
    for (const cur of frontier) {
      const groups = await related(cur.register_key, cur.entity_id);
      for (const g of groups) {
        if (g.direction !== direction) continue;
        for (const i of g.items) {
          if (seen.has(i.entity_id)) continue;
          if (nodes.length >= IMPACT_MAX_NODES) { truncated = true; break; }
          seen.add(i.entity_id);
          nodes.push({ register_key: g.register_key, entity_id: i.entity_id, record_id: i.record_id, title: i.title, state: i.state, site_id: i.site_id ?? null, depth: d, via_field: g.field, parent_entity_id: cur.entity_id });
          next.push({ register_key: g.register_key, entity_id: i.entity_id });
        }
        if (truncated) break;
      }
      if (truncated) break;
    }
    frontier = next;
  }
  return { nodes, truncated };
}

/** The sites the impact reaches: how many nodes sit on each site, and whether it leaves the site of the root record. */
export function siteSpread(rootSite: string | null, nodes: Pick<ImpactNode, 'site_id'>[]): { site_id: string | null; count: number }[] & { crosses_site?: boolean } {
  const by = new Map<string | null, number>();
  for (const n of nodes) by.set(n.site_id, (by.get(n.site_id) ?? 0) + 1);
  const out = [...by.entries()].map(([site_id, count]) => ({ site_id, count })).sort((a, b) => b.count - a.count || String(a.site_id).localeCompare(String(b.site_id))) as { site_id: string | null; count: number }[] & { crosses_site?: boolean };
  out.crosses_site = rootSite !== null && out.some((s) => s.site_id !== null && s.site_id !== rootSite);
  return out;
}

/**
 * L-A6: the task definitions that come after `start` (transitively), from the predecessor edges [definition, predecessor]; each once, with its distance. Pure.
 * A cycle in the data cannot loop: a definition is visited once.
 */
export function successorsOf(edges: [string, string][], start: string, maxDepth = 10): { def: string; depth: number }[] {
  const next = new Map<string, string[]>();
  for (const [def, pred] of edges) next.set(pred, [...(next.get(pred) ?? []), def]);
  const seen = new Set<string>([start]);
  const out: { def: string; depth: number }[] = [];
  let frontier = [start];
  for (let d = 1; d <= maxDepth && frontier.length > 0; d += 1) {
    const nf: string[] = [];
    for (const f of frontier) for (const n of next.get(f) ?? []) if (!seen.has(n)) { seen.add(n); out.push({ def: n, depth: d }); nf.push(n); }
    frontier = nf;
  }
  return out;
}
