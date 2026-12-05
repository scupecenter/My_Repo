import { describe, expect, it } from 'vitest';
import { applyQuery, metadataXml, parseQuery } from '../src/bi/odata';

const cols = [{ code: 'name', label_en: 'N', kind: 'text' as const }, { code: 'n', label_en: 'n', kind: 'number' as const }, { code: 'd', label_en: 'D', kind: 'date' as const }];
const rows = [
  { name: 'Alpha', n: 3, d: '2026-01-05' },
  { name: 'Beta', n: 7, d: '2026-01-05T10:20:00Z' },
  { name: 'alpine', n: 9, d: '2026-03-14' },
  { name: 'Gamma', n: null, d: null },
];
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
  it('filters on Edm.Date literals, comparing the date part of datetime values', () => {
    expect(names({ $filter: 'd eq 2026-01-05' })).toEqual(['Alpha', 'Beta']);
    expect(names({ $filter: 'd gt 2026-01-05' })).toEqual(['alpine']);
    expect(names({ $filter: 'd le 2026-01-05 or d eq null' })).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(() => run({ $filter: 'd eq 2026-13-01' })).toThrow();
  });
  it('refuses what it does not support instead of ignoring it', () => {
    expect(() => run({ $filter: 'zzz eq 1' })).toThrow(/Unknown property/);
    expect(() => run({ $expand: 'x' })).toThrow(/not supported/);
    expect(() => run({ $top: '-1' })).toThrow(/whole number/);
  });
  it('refuses a $filter over the length cap (the parser cannot be made to recurse without bound)', () => {
    expect(() => parseQuery({ $filter: `${'('.repeat(1500)}n eq 1${')'.repeat(1500)}` }, cols, 1000)).toThrow();
    expect(() => parseQuery({ $filter: "name eq 'a'" + " or name eq 'a'".repeat(200) }, cols, 1000)).toThrow();
    expect(() => parseQuery({ $filter: '(((n eq 1)))' }, cols, 1000)).not.toThrow();
  });
  it('writes metadata with a key and typed properties', () => {
    const m = metadataXml([{ key: 'sites', columns: cols }]);
    expect(m).toContain('<Key><PropertyRef Name="row_id"/>');
    expect(m).toContain('Edm.Double');
    expect(m).toContain('<Property Name="d" Type="Edm.Date"/>');
  });
});
