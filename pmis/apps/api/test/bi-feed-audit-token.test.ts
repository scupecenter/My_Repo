import { describe, expect, it } from 'vitest';
import { BiFeedService } from '../src/bi/bi-feed.service';

/* The audit row of a feed read carries the id of the API token (1701). db and source are stubs. */

const TOKEN = '22222222-2222-4222-8222-222222222222';
function make() {
  const audits: unknown[][] = [];
  const db = { tx: {
    $queryRaw: async () => [{ cap: 10 }],
    $executeRaw: async (q: { values: unknown[]; sql: string }) => { if (q.sql.includes('bi_feed_audit_read')) audits.push(q.values); return 1; },
  } };
  const source = { list: async () => [{ key: 'a', group: 'g', title_en: 'A', title_ar: 'A' }], read: async () => ({ as_of: 'x', truncated: false, columns: [], rows: [{}, {}] }) };
  return { svc: new BiFeedService(db as never, source as never, { forScope: async () => new Set<string>() } as never), audits };
}

describe('BI feed audit carries the token id', () => {
  it('passes the token id for the dataset list and for a page read', async () => {
    const { svc, audits } = make();
    const auth = { apiToken: { id: TOKEN, scopes: ['reports:bi_read'] } } as never;
    await svc.datasets(auth);
    await svc.rows(auth, 'a', { page: '1' });
    expect(audits).toEqual([['datasets', 1, 1, TOKEN], ['a', 2, 1, TOKEN]]);
  });
  it('passes null when the call has no token', async () => {
    const { svc, audits } = make();
    await svc.datasets({} as never);
    expect(audits[0]?.[3]).toBeNull();
  });
});
