import { describe, expect, it } from 'vitest';
import { fromEntityGroups, fromLinkGroups, summarise } from '../src/relations/impact.rules';

describe('impact rules', () => {
  it('an empty view has no dependents', () => {
    expect(summarise([])).toEqual({ total: 0, truncated: false, has_dependents: false, groups: [] });
  });
  it('sums the groups, drops empty ones and lists the largest first', () => {
    const r = summarise([
      ...fromEntityGroups([{ group: 'task', register_key: null, count: 2, truncated: false, items: [] }, { group: 'snag', register_key: null, count: 0, truncated: false, items: [] }]),
      ...fromLinkGroups([{ direction: 'from', register_key: 'invoices', field: 'po', total: 5, capped: false, items: [{ entity_id: 'e1', state: 'approved', title: 'INV-1' }] }]),
    ]);
    expect(r.total).toBe(7);
    expect(r.has_dependents).toBe(true);
    expect(r.groups.map((g) => g.group)).toEqual(['register', 'task']);
    expect(r.groups[0]).toMatchObject({ direction: 'from', register_key: 'invoices' });
    expect(r.groups[0]!.items[0]).toEqual({ id: 'e1', title: 'INV-1', state: 'approved', href: '/registers/invoices?record=e1' });
  });
  it('a capped group makes the total a lower bound', () => {
    const r = summarise(fromLinkGroups([{ direction: 'to', register_key: 'x', field: 'f', total: 200, capped: true, items: [] }]));
    expect(r.truncated).toBe(true);
    expect(r.groups[0]!.direction).toBe('to');
  });
});
