import { describe, expect, it } from 'vitest';
import { IMPACT_MAX_NODES, siteSpread, walkImpact, type RelatedGroupRow } from '../src/registers/link-impact';

const item = (id: string, site?: string) => ({ entity_id: id, record_id: `r-${id}`, state: 'approved', title: `T-${id}`, ...(site ? { site_id: site } : {}) });
const graph: Record<string, RelatedGroupRow[]> = {
  a: [{ direction: 'from', register_key: 'warehouse', field: 'procurement_order_id', items: [item('b', 's1'), item('c', 's2')] }, { direction: 'to', register_key: 'risks', field: 'x', items: [item('z')] }],
  b: [{ direction: 'from', register_key: 'issues', field: 'f', items: [item('d', 's1'), item('a', 's1')] }],
  d: [{ direction: 'from', register_key: 'quality', field: 'g', items: [item('e', 's1')] }],
};
const related = async (_r: string, e: string) => graph[e] ?? [];

describe('walkImpact (L-A6)', () => {
  it('follows the records that name this one, by depth, never revisiting the root or a repeat', async () => {
    const { nodes, truncated } = await walkImpact({ register_key: 'procurement', entity_id: 'a' }, 'from', 2, related);
    expect(nodes.map((n) => [n.entity_id, n.depth])).toEqual([['b', 1], ['c', 1], ['d', 2]]);
    expect(nodes[2]?.parent_entity_id).toBe('b');
    expect(truncated).toBe(false);
  });
  it('depth is capped at 3 and the other direction is not mixed in', async () => {
    const { nodes } = await walkImpact({ register_key: 'procurement', entity_id: 'a' }, 'from', 9, related);
    expect(nodes.map((n) => n.entity_id)).toEqual(['b', 'c', 'd', 'e']);
    const to = await walkImpact({ register_key: 'procurement', entity_id: 'a' }, 'to', 1, related);
    expect(to.nodes.map((n) => n.entity_id)).toEqual(['z']);
  });
  it('stops at the node cap and says so', async () => {
    const many: RelatedGroupRow[] = [{ direction: 'from', register_key: 'x', field: 'f', items: Array.from({ length: IMPACT_MAX_NODES + 5 }, (_, i) => item(`n${i}`)) }];
    const r = await walkImpact({ register_key: 'p', entity_id: 'root' }, 'from', 1, async () => many);
    expect(r.nodes.length).toBe(IMPACT_MAX_NODES);
    expect(r.truncated).toBe(true);
  });
});

describe('siteSpread', () => {
  it('counts nodes per site and flags a spread to another site', () => {
    const s = siteSpread('s1', [{ site_id: 's1' }, { site_id: 's1' }, { site_id: 's2' }, { site_id: null }]);
    expect(s[0]).toEqual({ site_id: 's1', count: 2 });
    expect(s.crosses_site).toBe(true);
    expect(siteSpread('s1', [{ site_id: 's1' }, { site_id: null }]).crosses_site).toBe(false);
  });
});

import { successorsOf } from '../src/registers/link-impact';
describe('successorsOf (L-A6)', () => {
  it('lists the later definitions once each, with their distance, and survives a cycle', () => {
    const edges: [string, string][] = [['b', 'a'], ['c', 'b'], ['d', 'b'], ['d', 'c'], ['a', 'd']];
    expect(successorsOf(edges, 'a')).toEqual([{ def: 'b', depth: 1 }, { def: 'c', depth: 2 }, { def: 'd', depth: 2 }]);
    expect(successorsOf(edges, 'x')).toEqual([]);
  });
});
