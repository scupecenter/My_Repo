/**
 * Cross-project dependencies on the one graph engine (#4028, P0-4): cycle,
 * critical lag chain and bounded cross-project impact, pure.
 */
import { describe, expect, it } from 'vitest';
import { analyseDependencies, crossProjectImpact, dependencyCycle } from '../src/pmo-features/pmo-dependency-graph';

const A = 'a', B = 'b', C = 'c', D = 'd';
const edges = [
  { id: '1', source_project_id: A, target_project_id: B, link_type: 'FS', lag_days: 5, status: 'active' },
  { id: '2', source_project_id: B, target_project_id: C, link_type: 'SS', lag_days: 2, status: 'active' },
  { id: '3', source_project_id: A, target_project_id: D, link_type: 'FF', lag_days: 1, status: 'resolved' },
];

describe('pmo dependency graph adapter', () => {
  it('order and critical lag chain come from the graph engine; resolved links are out', () => {
    const r = analyseDependencies(edges);
    expect(r.ok).toBe(true);
    expect(r.cycle).toBe(null);
    expect(r.order).toEqual([A, B, C]);
    expect(r.criticalPath).toEqual([A, B, C]);
    expect(r.criticalLength).toBe(7);
  });
  it('a candidate closing a cycle is named as a closed path; re-saving itself is not', () => {
    const cycle = dependencyCycle(edges, { source_project_id: C, target_project_id: A, link_type: 'FS', lag_days: 0 });
    expect(cycle).toEqual([A, B, C, A]);
    expect(dependencyCycle(edges, { ...edges[0]! })).toBe(null);
  });
  it('cross-project impact is bounded and depth-ordered, both directions', () => {
    expect(crossProjectImpact(edges, A)).toEqual([
      { project_id: B, depth: 1 },
      { project_id: C, depth: 2 },
    ]);
    expect(crossProjectImpact(edges, C, 'upstream')).toEqual([
      { project_id: B, depth: 1 },
      { project_id: A, depth: 2 },
    ]);
  });
});
