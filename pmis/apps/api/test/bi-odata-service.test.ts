import { describe, expect, it } from 'vitest';
import { tokenMayCall } from '../src/auth/token-routes';
import type { AuthContext } from '../src/auth/auth.types';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';
import { BiODataService } from '../src/bi/bi-odata.service';
import { ODataError } from '../src/bi/odata';

const auth = {} as AuthContext;
const BASE = 'https://w.example/api/v1/bi/odata';

/** A fake source: two datasets; one key and one column code need sanitising, one column is named row_id. */
function source(): BiDatasetSource & { reads: { key: string; params: unknown }[] } {
  const reads: { key: string; params: unknown }[] = [];
  return {
    reads,
    async list() {
      return [
        { key: 'my-sites', group: 'g', title_en: 'Sites', title_ar: 'مواقع' },
        { key: 'qty', group: 'g', title_en: 'Quantities', title_ar: 'كميات' },
      ];
    },
    async read(_a: AuthContext, key: string, params: { region_id?: number; from?: string; to?: string }) {
      reads.push({ key, params });
      if (key === 'my-sites') {
        return {
          as_of: '2026-12-02T00:00:00Z',
          truncated: false,
          columns: [
            { code: 'site-code', label_en: 'Site', kind: 'text' as const },
            { code: 'row_id', label_en: 'Source row', kind: 'number' as const },
            { code: 'amount', label_en: 'Amount', kind: 'number' as const },
          ],
          rows: [
            { 'site-code': 'A-1', row_id: 55, amount: 3 },
            { 'site-code': 'B-2', row_id: 56, amount: 7 },
            { 'site-code': 'C-3', row_id: 57, amount: 9 },
          ],
        };
      }
      if (key === 'qty') return { as_of: '2026-12-02T00:00:00Z', truncated: false, columns: [{ code: 'n', label_en: 'N', kind: 'number' as const }], rows: [{ n: 1 }] };
      return null;
    },
  };
}

/** The service over a fake db: the gate answers `cap`, every audit call is recorded. */
function svc(cap: number) {
  const src = source();
  const audits: unknown[] = [];
  const db = { tx: { $queryRaw: async () => [{ cap }], $executeRaw: async (q: unknown) => { audits.push(q); return 1; } } };
  return { s: new BiODataService(db as never, src, { forScope: async () => new Set<string>() } as never), src, audits };
}

describe('BI OData service document and metadata', () => {
  it('lists the entity sets under sanitised names', async () => {
    const { s, audits } = svc(1000);
    const doc = (await s.serviceDocument(auth, BASE)) as { '@odata.context': string; value: { name: string; kind: string; url: string }[] };
    expect(doc['@odata.context']).toBe(`${BASE}/$metadata`);
    expect(doc.value.map((v) => v.name)).toEqual(['my_sites', 'qty']);
    expect(audits.length).toBe(1);
  });

  it('writes $metadata with sanitised type, set and property names and the row_id key', async () => {
    const { s } = svc(1000);
    const m = await s.metadata(auth);
    expect(m).toContain('<EntitySet Name="my_sites" EntityType="Workspace.Bi.my_sites"/>');
    expect(m).toContain('<EntityType Name="my_sites">');
    expect(m).toContain('<Property Name="site_code" Type="Edm.String"/>');
    expect(m).toContain('<Property Name="amount" Type="Edm.Double"/>');
    // the real row_id column survives, renamed off the synthetic key
    expect(m).toContain('<Property Name="row_id_2" Type="Edm.Double"/>');
    expect(m).toContain('<Key><PropertyRef Name="row_id"/></Key>');
  });
});

describe('BI OData entity set', () => {
  it('adds row_id as the 1-based position and returns context, count and page', async () => {
    const { s } = svc(1000);
    const r = (await s.entitySet(auth, 'my_sites', { $count: 'true' }, BASE)) as Record<string, unknown>;
    expect(r['@odata.context']).toBe(`${BASE}/$metadata#my_sites`);
    expect(r['@odata.count']).toBe(3);
    expect(r['@odata.nextLink']).toBeUndefined();
    const v = r.value as Record<string, unknown>[];
    expect(v[0]).toEqual({ row_id: 1, site_code: 'A-1', row_id_2: 55, amount: 3 });
    expect(v[2]?.row_id).toBe(3);
  });

  it('pages at the row cap and carries the query into the nextLink', async () => {
    const { s } = svc(2);
    const r = (await s.entitySet(auth, 'my_sites', { region_id: '3', $orderby: 'amount desc' }, BASE)) as Record<string, unknown>;
    const v = r.value as Record<string, unknown>[];
    expect(v.map((x) => x.amount)).toEqual([9, 7]);
    const next = new URL(r['@odata.nextLink'] as string);
    expect(next.searchParams.get('$skip')).toBe('2');
    expect(next.searchParams.get('$top')).toBeNull();
    expect(next.searchParams.get('region_id')).toBe('3');
    expect(next.searchParams.get('$orderby')).toBe('amount desc');
    // the next page is the rest, with no further link
    const r2 = (await s.entitySet(auth, 'my_sites', { region_id: '3', $orderby: 'amount desc', $skip: '2' }, BASE)) as Record<string, unknown>;
    expect((r2.value as Record<string, unknown>[]).map((x) => x.amount)).toEqual([3]);
    expect(r2['@odata.nextLink']).toBeUndefined();
  });

  it('shrinks a client $top across pages instead of losing it', async () => {
    const { s } = svc(2);
    const r = (await s.entitySet(auth, 'my_sites', { $top: '3' }, BASE)) as Record<string, unknown>;
    expect((r.value as unknown[]).length).toBe(2);
    const next = new URL(r['@odata.nextLink'] as string);
    expect(next.searchParams.get('$top')).toBe('1');
    expect(next.searchParams.get('$skip')).toBe('2');
    const r2 = (await s.entitySet(auth, 'my_sites', { $top: '1', $skip: '2' }, BASE)) as Record<string, unknown>;
    expect((r2.value as unknown[]).length).toBe(1);
    expect(r2['@odata.nextLink']).toBeUndefined();
  });

  it('a $top the page already covers gets no nextLink', async () => {
    const { s } = svc(1000);
    const r = (await s.entitySet(auth, 'my_sites', { $top: '2' }, BASE)) as Record<string, unknown>;
    expect((r.value as unknown[]).length).toBe(2);
    expect(r['@odata.nextLink']).toBeUndefined();
  });

  it('filters and selects on the sanitised names', async () => {
    const { s, src } = svc(1000);
    const r = (await s.entitySet(auth, 'my_sites', { $filter: "site_code eq 'B-2'", $select: 'site_code', region_id: '3', from: '2026-01-01', to: '2026-12-31' }, BASE)) as Record<string, unknown>;
    expect(r.value).toEqual([{ site_code: 'B-2' }]);
    expect(src.reads[0]).toEqual({ key: 'my-sites', params: { region_id: 3, from: '2026-01-01', to: '2026-12-31' } });
  });

  it('audits once per read', async () => {
    const { s, audits } = svc(1000);
    await s.entitySet(auth, 'my_sites', {}, BASE);
    expect(audits.length).toBe(1);
  });

  it('refuses bad input instead of ignoring it', async () => {
    const { s } = svc(1000);
    await expect(s.entitySet(auth, 'my_sites', { $format: 'xml' }, BASE)).rejects.toThrow(ODataError);
    await expect(s.entitySet(auth, 'my_sites', { foo: '1' }, BASE)).rejects.toThrow(/not supported/);
    await expect(s.entitySet(auth, 'my_sites', { region_id: '0' }, BASE)).rejects.toThrow(/region_id/);
    await expect(s.entitySet(auth, 'my_sites', { from: 'yesterday' }, BASE)).rejects.toThrow(/YYYY-MM-DD/);
    await expect(s.entitySet(auth, 'my_sites', { $expand: 'x' }, BASE)).rejects.toThrow(/not supported/);
    await expect(s.entitySet(auth, 'my_sites', { $filter: 'nope eq 1' }, BASE)).rejects.toThrow(/Unknown property/);
    // $format=json is the one accepted value
    await expect(s.entitySet(auth, 'my_sites', { $format: 'json' }, BASE)).resolves.toBeDefined();
  });

  it('carries the since watermark through and answers it back', async () => {
    const { s, src } = svc(1000);
    const r = (await s.entitySet(auth, 'my_sites', { since: '2026-01-31T00:00:00Z' }, BASE)) as Record<string, unknown>;
    expect(r['@workspace.watermark']).toBe('2026-12-02T00:00:00Z');
    expect(src.reads[0]).toEqual({ key: 'my-sites', params: { since: '2026-01-31T00:00:00Z' } });
  });

  it('keeps since across the nextLink and refuses a bad one', async () => {
    const { s } = svc(2);
    const r = (await s.entitySet(auth, 'my_sites', { since: '2026-01-31T00:00:00Z' }, BASE)) as Record<string, unknown>;
    const next = new URL(r['@odata.nextLink'] as string);
    expect(next.searchParams.get('since')).toBe('2026-01-31T00:00:00Z');
    await expect(s.entitySet(auth, 'my_sites', { since: '2026-01-31' }, BASE)).rejects.toThrow(/ISO 8601/);
    expect(await s.count(auth, 'my_sites', { since: '2026-01-31T00:00:00Z' })).toBe('3');
  });

  it('answers 404 for an unknown set', async () => {
    const { s } = svc(1000);
    const e = await s.entitySet(auth, 'nope', {}, BASE).catch((x: unknown) => x);
    expect((e as { getStatus(): number }).getStatus()).toBe(404);
  });
});

describe('BI OData $count segment', () => {
  it('counts after $filter', async () => {
    const { s } = svc(1000);
    expect(await s.count(auth, 'my_sites', {})).toBe('3');
    expect(await s.count(auth, 'my_sites', { $filter: 'amount gt 3' })).toBe('2');
  });

  it('applies no other query option', async () => {
    const { s } = svc(1000);
    await expect(s.count(auth, 'my_sites', { $orderby: 'amount' })).rejects.toThrow(/does not apply/);
    await expect(s.count(auth, 'nope', {})).rejects.toMatchObject({ status: 404 });
  });
});

describe('reports:bi_read token scope on the OData routes', () => {
  it('reaches GET /bi/odata and everything under it, nothing else', () => {
    const s = ['reports:bi_read'];
    expect(tokenMayCall(s, 'GET', '/bi/odata')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata/$metadata')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata/my_sites')).toBe(true);
    expect(tokenMayCall(s, 'GET', '/bi/odata/my_sites/$count')).toBe(true);
    expect(tokenMayCall(s, 'POST', '/bi/odata')).toBe(false);
    expect(tokenMayCall(['reports:read'], 'GET', '/bi/odata')).toBe(false);
  });
});
