import { describe, expect, it } from 'vitest';
import { buildGroups, MAX_ITEMS, regionAllows, unionRegions, type RawRow } from '../src/relations/entity-related.rules';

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

describe('entity related: one group in full (L-A2)', () => {
  it('lists up to the given cap instead of the first MAX_ITEMS', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row('task', 1, i));
    expect(buildGroups(rows, () => true, false)[0]?.items.length).toBe(MAX_ITEMS);
    const g = buildGroups(rows, () => true, false, 200)[0];
    expect(g?.items.length).toBe(12);
    expect(g?.count).toBe(12);
  });
});

describe('entity related: kinds (L-A2)', () => {
  it('meeting is a kind of its own', async () => {
    const { ENTITY_KINDS } = await import('../src/relations/entity-related.rules');
    expect(ENTITY_KINDS).toContain('meeting');
  });
});
