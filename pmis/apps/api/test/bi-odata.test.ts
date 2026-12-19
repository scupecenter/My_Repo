import { describe, expect, it } from 'vitest';
import { applyQuery, metadataXml, parseQuery } from '../src/bi/odata';

const cols = [{ code: 'name', label_en: 'N', kind: 'text' as const }, { code: 'n', label_en: 'n', kind: 'number' as const }];
const rows = [{ name: 'Alpha', n: 3 }, { name: 'Beta', n: 7 }, { name: 'alpine', n: 9 }, { name: 'Gamma', n: null }];
const run = (q: Record<string, string>) => applyQuery(rows, parseQuery(q, cols, 1000));
const names = (q: Record<string, string>) => run(q).rows.map((r) => r.name);

describe('BI feed OData query options', () => {
  it('filters', () => {
    expect(names({ $filter: 'n gt 3' })).toEqual(['Beta', 'alpine']);
    expect(names({ $filter: "contains(name,'alp') and n ge 3" })).toEqual(['Alpha', 'alpine']);
    expect(names({ $filter: 'n eq null' })).toEqual(['Gamma']);
    expect(names({ $filter: "not (n lt 8) or name eq 'Beta'" })).toEqual(['Beta', 'alpine', 'Gamma']);
  });
  it('orders, skips, tops, selects and counts', () => {
    const r = run({ $orderby: 'n desc', $top: '2', $skip: '1', $select: 'name' });
    expect(r.rows).toEqual([{ name: 'Beta' }, { name: 'Alpha' }]);
    expect(r.more).toBe(true);
    expect(r.total).toBe(4);
  });
  it('refuses what it does not support instead of ignoring it', () => {
    expect(() => run({ $filter: 'zzz eq 1' })).toThrow(/Unknown property/);
    expect(() => run({ $expand: 'x' })).toThrow(/not supported/);
    expect(() => run({ $top: '-1' })).toThrow(/whole number/);
  });
  it('writes metadata with a key and typed properties', () => {
    const m = metadataXml([{ key: 'sites', columns: cols }]);
    expect(m).toContain('<Key><PropertyRef Name="row_id"/>');
    expect(m).toContain('Edm.Double');
  });
});
