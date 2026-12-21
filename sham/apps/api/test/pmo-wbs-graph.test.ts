/** WBS on the one graph engine (#4028, P0-4): cycle, order, critical chain, impact. Pure. */
import { describe, expect, it } from 'vitest';
import { analyseWbs, wbsDependencyCycle, wbsImpact } from '../src/pmo-wbs/pmo-wbs-graph';

const nodes = [
  { id: '1', code: 'A', duration_days: 3 },
  { id: '2', code: 'A.1', duration_days: 4 },
  { id: '3', code: 'B', duration_days: 1 },
];
const edges = [
  { from_node_id: '1', to_node_id: '2', kind: 'FS', lag_days: 0 },
  { from_node_id: '1', to_node_id: '3', kind: 'SS', lag_days: 1 },
];

describe('wbs graph adapter', () => {
  it('critical chain is the longest duration+lag path, in codes', () => {
    const r = analyseWbs(nodes, edges);
    expect(r.cycle).toBe(null);
    expect(r.critical_path_codes).toEqual(['A', 'A.1']);
    expect(r.critical_length).toBe(7);
    expect(r.order_codes[0]).toBe('A');
  });
  it('a cycle-closing dependency is named; updating the same link is not a cycle', () => {
    expect(wbsDependencyCycle(nodes, edges, { from_node_id: '2', to_node_id: '1', kind: 'FS', lag_days: 0 }))
      .toEqual(['A', 'A.1', 'A']);
    expect(wbsDependencyCycle(nodes, edges, { from_node_id: '1', to_node_id: '2', kind: 'FS', lag_days: 2 })).toBe(null);
  });
  it('impact walks downstream with depth', () => {
    expect(wbsImpact(nodes, edges, '1')).toEqual([
      { id: '2', code: 'A.1', depth: 1 },
      { id: '3', code: 'B', depth: 1 },
    ]);
  });
});
