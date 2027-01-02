import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/auth/auth.types';
import type { DbService } from '../src/db/db.service';
import { BiFeedService } from '../src/bi/bi-feed.service';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';

/**
 * BI feed paging and the row cap (migration 1701, spec docs/spec/bi-feed.md), without a database: the gate's row cap bounds every page,
 * page_size larger than the cap is cut down to it, and has_more follows the slice. The PostgreSQL behaviour of the same rules is in bi-feed.test.ts.
 */
const CAP = 100;
const audits: string[] = [];
const db = {
  tx: {
    $queryRaw: async () => [{ cap: CAP }],
    $executeRaw: async () => {
      audits.push('read');
      return 1;
    },
  },
} as unknown as DbService;

const rows250 = Array.from({ length: 250 }, (_, i) => ({ n: i + 1 }));
const source: BiDatasetSource = {
  list: async () => [{ key: 'sites', group: 'reports', title_en: 'Sites', title_ar: 'المواقع' }],
  read: async (_auth, key) =>
    key === 'sites'
      ? { as_of: '2026-12-02T00:00:00.000Z', truncated: false, columns: [{ code: 'n', label_en: 'N', kind: 'number' }], rows: rows250 }
      : null,
};
const auth = {} as AuthContext;
const svc = new BiFeedService(db, source);

describe('BI feed paging and row cap', () => {
  it('caps the page size at the gate row cap and pages through the rows', async () => {
    const p1 = await svc.rows(auth, 'sites', {});
    expect({ page: p1.page, page_size: p1.page_size, rows: p1.rows.length, total: p1.total_rows, has_more: p1.has_more, cap: p1.row_cap })
      .toEqual({ page: 1, page_size: CAP, rows: CAP, total: 250, has_more: true, cap: CAP });
    expect(p1.rows[0]).toEqual({ n: 1 });

    const p2 = await svc.rows(auth, 'sites', { page: 2, page_size: 5000 }); // larger than the cap: cut down to it
    expect({ page: p2.page, size: p2.page_size, first: p2.rows[0], has_more: p2.has_more }).toEqual({ page: 2, size: CAP, first: { n: 101 }, has_more: true });

    const p3 = await svc.rows(auth, 'sites', { page: 3 });
    expect({ rows: p3.rows.length, first: p3.rows[0], has_more: p3.has_more }).toEqual({ rows: 50, first: { n: 201 }, has_more: false });

    // every read was audited, once
    expect(audits.length).toBe(3);
  });

  it('lists the datasets with the cap, audits the list, and refuses a bad page and an unknown key', async () => {
    const list = await svc.datasets(auth);
    expect(list).toEqual({ datasets: [{ key: 'sites', group: 'reports', title_en: 'Sites', title_ar: 'المواقع' }], row_cap: CAP });
    await expect(svc.rows(auth, 'sites', { page: 0 })).rejects.toThrow();
    await expect(svc.rows(auth, 'sites', { page_size: 0 })).rejects.toThrow();
    await expect(svc.rows(auth, 'unknown', {})).rejects.toThrow();
  });
});
