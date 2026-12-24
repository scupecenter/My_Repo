import { describe, expect, it } from 'vitest';
import { affectedFlows, affectedTriggers, buildGroups, buildImpactPaths, clampImpactDepth, crossControlCard, MAX_ITEMS, regionAllows, traceValue, unionRegions, type ImpactNode, type RawRow } from '../src/relations/entity-related.rules';

const row = (group: string, region: number | null, n: number, rk: string | null = null, is_global = false): RawRow => ({ group, register_key: rk, region_id: region, is_global, item: { id: `${group}-${n}`, title: `T${n}`, state: 'open', href: null } });

describe('entity related: region rules', () => {
  it('all regions allows everything, an empty list nothing', () => {
    expect(regionAllows(null, 4)).toBe(true);
    expect(regionAllows([], 4, true)).toBe(false);
  });
  it('a list allows only its regions, and a global row only without a region', () => {
    expect(regionAllows([1, 2], 2)).toBe(true);
    expect(regionAllows([1, 2], 3)).toBe(false);
    expect(regionAllows([1], null, true)).toBe(true);
    expect(regionAllows([1], null, false)).toBe(false);
  });
  it('the union of two views: all wins, else both lists', () => {
    expect(unionRegions(null, [1])).toBeNull();
    expect(unionRegions([2, 1], [3, 1])).toEqual([1, 2, 3]);
    expect(unionRegions([], [])).toEqual([]);
  });
});

describe('entity related: groups', () => {
  const rows = [row('task', 1, 1), row('task', 2, 2), row('snag', 1, 3), row('register', 1, 4, 'procurement'), row('register', 1, 5, 'invoices')];
  it('leaves out a group the caller may not read, with its count and ids', () => {
    const g = buildGroups(rows, (grp, rk) => grp !== 'snag' && rk !== 'invoices', false);
    expect(g.map((x) => `${x.group}:${x.register_key ?? ''}:${x.count}`).sort()).toEqual(['register:procurement:1', 'task::2']);
    expect(JSON.stringify(g)).not.toContain('snag-3');
    expect(JSON.stringify(g)).not.toContain('register-5');
  });
  it('counts only rows of readable regions', () => {
    const g = buildGroups(rows, (_grp, _rk, region) => region === 1, false);
    expect(g.find((x) => x.group === 'task')?.count).toBe(1);
  });
  it('lists the first items only, counts all, and passes the cap flag on', () => {
    const many = Array.from({ length: MAX_ITEMS + 3 }, (_, i) => row('task', 1, i));
    const g = buildGroups(many, () => true, true)[0]!;
    expect(g.count).toBe(MAX_ITEMS + 3); expect(g.items).toHaveLength(MAX_ITEMS); expect(g.truncated).toBe(true);
  });
  it('sorts by count, then name', () => {
    const g = buildGroups([row('snag', 1, 1), row('task', 1, 2), row('task', 1, 3)], () => true, false);
    expect(g.map((x) => x.group)).toEqual(['task', 'snag']);
  });
});

describe('relationship and trigger impact', () => {
  const node = (key: string): ImpactNode => ({ key, kind: 'task', id: key, title: key, register_key: null, href: null });
  it('clamps depth to 1..5 with default 3', () => {
    expect(clampImpactDepth(undefined)).toBe(3); expect(clampImpactDepth('0')).toBe(1); expect(clampImpactDepth('9')).toBe(5); expect(clampImpactDepth('x')).toBe(3);
  });
  it('builds multi-level paths cycle-safe and capped', () => {
    const adj = new Map([['a', [node('b'), node('c')]], ['b', [node('a'), node('d')]], ['c', [node('d')]], ['d', [node('b')]]]);
    const { paths } = buildImpactPaths(node('a'), adj, 3);
    expect(paths.map((p) => p.nodes.map((n) => n.key).join('>'))).toContain('a>b>d');
    expect(paths.every((p) => new Set(p.nodes.map((n) => n.key)).size === p.nodes.length)).toBe(true);
    expect(buildImpactPaths(node('a'), adj, 3, 1).truncated).toBe(true);
  });
  it('selects affected triggers and flows and traces a value to its result', () => {
    const triggers = [{ id: 't1', register_key: 'procurement', field_code: 'po', target_register: 'warehouse', source_field: 'due_date', target_field: 'need_date', enabled: true },
      { id: 't2', register_key: 'issues', field_code: 'x', target_register: 'risks', source_field: 'due_date', target_field: 'd', enabled: true }];
    const flows = [{ id: 'f1', code: 'notify-warehouse', enabled: true, trigger_register_key: 'warehouse', action_types: ['notify'], link_trigger_ids: [] },
      { id: 'f2', code: 'other', enabled: true, trigger_register_key: 'risks', action_types: ['email'], link_trigger_ids: ['t1'] }];
    const regs = new Set(['procurement', 'warehouse']);
    expect(affectedTriggers(regs, triggers).map((t) => t.id)).toEqual(['t1']);
    expect(affectedFlows(regs, new Set(['t1']), flows).map((f) => f.id)).toEqual(['f1', 'f2']);
    const trace = traceValue('due_date', '2027-01-01', affectedTriggers(regs, triggers), affectedFlows(regs, new Set(['t1']), flows));
    expect(trace.map((x) => x.kind)).toEqual(['source', 'link_trigger', 'automation_flow', 'automation_flow']);
    expect(trace[1]).toMatchObject({ register_key: 'warehouse', field: 'need_date', value: '2027-01-01' });
  });
  it('builds the Cross-Control card from baseline, risk and allocation before approval', () => {
    const n = (key: string, rk: string): ImpactNode => ({ key, kind: 'register', id: key, title: key, register_key: rk, href: null });
    const card = crossControlCard([{ depth: 1, nodes: [node('a'), n('b', 'pmo-baseline'), n('r', 'pmo-risk'), n('al', 'pmo-allocation'), n('c', 'change-requests')] }]);
    expect([card.baseline.length, card.risk.length, card.allocation.length, card.change.length, card.approval_required]).toEqual([1, 1, 1, 1, true]);
  });
  it('Cross-Control card names a missing source explicitly and keeps approval required (item 30)', () => {
    const n = (key: string, rk: string): ImpactNode => ({ key, kind: 'register', id: key, title: key, register_key: rk, href: null });
    const card = crossControlCard([{ depth: 1, nodes: [node('a'), n('b', 'pmo-baseline')] }]);
    expect(card.sources.baseline.state).toBe('present');
    expect(card.sources.risk.state).toBe('missing');
    expect(card.sources.allocation.state).toBe('missing');
    expect(card.missing_sources).toEqual(['risk', 'allocation']);
    expect(card.approval_required).toBe(true);
    expect(card.summary).toContain('missing source(s): risk, allocation');
    const empty = crossControlCard([]);
    expect(empty.missing_sources).toEqual(['baseline', 'risk', 'allocation']);
    expect(empty.approval_required).toBe(true);
  });

});

describe('Cross-Control Change Impact acceptance (item 30, 6/6)', () => {
  const n = (key: string, rk: string | null, title = key): ImpactNode =>
    ({ key, kind: 'register', id: key, title, register_key: rk, href: null });
  const anchor = n('a', null);
  it('1/6 all three sources present: no missing source, counts exact', () => {
    const card = crossControlCard([{ depth: 1, nodes: [anchor, n('b', 'pmo-baseline'), n('r', 'pmo-risk'), n('al', 'pmo-allocation')] }]);
    expect(card.missing_sources).toEqual([]);
    expect(card.counts).toEqual({ baseline: 1, risk: 1, allocation: 1, change: 0, total: 3 });
    expect(card.sources.baseline.state).toBe('present');
    expect(card.complete).toBe(true); expect(card.truncated).toBe(false);
  });
  it('2/6 a missing source is explicit, never a silent zero, approval stays required', () => {
    const card = crossControlCard([{ depth: 1, nodes: [anchor, n('r', 'risks')] }]);
    expect(card.missing_sources).toEqual(['baseline', 'allocation']);
    expect(card.sources.baseline).toEqual({ state: 'missing', nodes: [] });
    expect(card.complete).toBe(false);
    expect(card.approval_required).toBe(true);
  });
  it('3/6 the same node reached by many paths is counted once', () => {
    const b = n('b', 'baseline');
    const card = crossControlCard([
      { depth: 1, nodes: [anchor, b] },
      { depth: 2, nodes: [anchor, n('x', 'procurement'), b] },
    ]);
    expect(card.baseline).toHaveLength(1);
    expect(card.counts.total).toBe(2);
  });
  it('4/6 the anchor itself never appears on its own card', () => {
    const card = crossControlCard([{ depth: 1, nodes: [n('a', 'pmo-baseline'), n('r', 'pmo-risk')] }]);
    expect(card.baseline).toEqual([]);
    expect(card.missing_sources).toContain('baseline');
  });
  it('5/6 register_key decides; a foreign register title cannot fake a source', () => {
    const card = crossControlCard([{ depth: 1, nodes: [anchor,
      n('p', 'procurement', 'risk baseline allocation'), n('e', 'finance', 'exchange rate')] }]);
    expect(card.counts).toEqual({ baseline: 0, risk: 0, allocation: 0, change: 0, total: 2 });
    const titled = crossControlCard([{ depth: 1, nodes: [anchor, n('t', null, 'Schedule baseline')] }]);
    expect(titled.baseline).toHaveLength(1);
    const ambiguous = crossControlCard([{ depth: 1, nodes: [anchor, n('u', null, 'Risk cost allocation')] }]);
    expect(ambiguous.counts.baseline + ambiguous.counts.risk + ambiguous.counts.allocation).toBe(1);
    expect(ambiguous.complete).toBe(false);
  });
  it('6/6 change nodes are named and the summary states counts before approval', () => {
    const card = crossControlCard([{ depth: 1, nodes: [anchor, n('c', 'change-requests'), n('b', 'cost-baseline')] }]);
    expect(card.change.map((x) => x.key)).toEqual(['c']);
    expect(card.summary).toContain('Baseline 1, risk 0, allocation 0');
    expect(card.summary).toContain('approval required before Change Request approval');
    const capped = crossControlCard([{ depth: 1, nodes: [anchor, n('b', 'pmo-baseline'), n('r', 'pmo-risk'), n('al', 'pmo-allocation')] }], { truncated: true });
    expect(capped.missing_sources).toEqual([]);
    expect(capped.complete).toBe(false); expect(capped.truncated).toBe(true);
    expect(capped.approval_required).toBe(true);
    expect(capped.summary).toContain('impact paths capped, card incomplete');
  });
});
