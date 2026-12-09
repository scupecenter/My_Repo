import { Prisma } from '../src/generated/prisma/client';
import { describe, expect, it } from 'vitest';
import { compileFilter, OPERATORS, parseFilterTree, type FilterCatalog } from '../src/views/filter-compiler';

/** LH-15: the "linked" / "not linked" operators of the existing filter JSON, on a field of type link (the row's entity id). */
const catalog: FilterCatalog = new Map([
  ['has_links', { key: 'has_links', label_en: 'Linked records', type: 'link', expr: Prisma.sql`r.entity_id` }],
  ['state', { key: 'state', label_en: 'State', type: 'text', expr: Prisma.sql`r.state` }],
]);
const sql = (tree: unknown) => compileFilter(parseFilterTree(tree), catalog).sql;

describe('linked filter operator', () => {
  it('offers exactly linked and not_linked on a link field', () => {
    expect(OPERATORS.link).toEqual(['linked', 'not_linked']);
  });
  it('compiles linked to an EXISTS over the link store and not_linked to NOT EXISTS, with no bound value', () => {
    expect(sql({ op: 'and', items: [{ field: 'has_links', operator: 'linked' }] })).toMatch(/EXISTS \(SELECT 1 FROM record_links/);
    expect(sql({ op: 'and', items: [{ field: 'has_links', operator: 'not_linked' }] })).toMatch(/NOT EXISTS \(SELECT 1 FROM record_links/);
  });
  it('combines with other conditions in the same tree', () => {
    const s = sql({ op: 'and', items: [{ field: 'state', operator: 'is', value: 'approved' }, { field: 'has_links', operator: 'not_linked' }] });
    expect(s).toContain('r.state');
    expect(s).toContain('record_links');
  });
  it('refuses the operators of other field types on a link field, and linked on a text field', () => {
    expect(() => sql({ op: 'and', items: [{ field: 'has_links', operator: 'is', value: 'x' }] })).toThrow();
    expect(() => sql({ op: 'and', items: [{ field: 'state', operator: 'linked' }] })).toThrow();
  });
  it('limits a list of one kind of record to the links of that kind (LH-15 follow-up: sites, tasks, documents)', () => {
    const kinded: FilterCatalog = new Map([['has_links', { key: 'has_links', label_en: 'Linked records', type: 'link', expr: Prisma.sql`s.id`, link_kind: 'site' }]]);
    const c = compileFilter(parseFilterTree({ op: 'and', items: [{ field: 'has_links', operator: 'linked' }] }), kinded);
    expect(c.sql).toMatch(/from_kind =/);
    expect(c.sql).toMatch(/to_kind =/);
    expect(c.values).toContain('site');
  });
});
