import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/auth/auth.types';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';
import { BiFeedService } from '../src/bi/bi-feed.service';

const auth = {} as AuthContext;

function svc() {
  const reads: { key: string; params: unknown }[] = [];
  const source: BiDatasetSource = {
    async list() {
      return [{ key: 'sites', group: 'g', title_en: 'Sites', title_ar: 'مواقع' }];
    },
    async read(_a: AuthContext, key: string, params: { region_id?: number; from?: string; to?: string; since?: string }) {
      reads.push({ key, params });
      return {
        as_of: '2026-12-02T00:00:00Z',
        truncated: false,
        columns: [{ code: 'name', label_en: 'N', kind: 'text' as const }],
        rows: [{ name: 'A' }, { name: 'B' }],
      };
    },
  };
  const audits: unknown[] = [];
  const db = { tx: { $queryRaw: async () => [{ cap: 1000 }], $executeRaw: async (q: unknown) => { audits.push(q); return 1; } } };
  return { s: new BiFeedService(db as never, source, { forScope: async () => new Set<string>() } as never), reads, audits };
}

describe('BI feed changed-since watermark', () => {
  it('passes since through and answers the watermark', async () => {
    const { s, reads } = svc();
    const r = await s.rows(auth, 'sites', { since: '2026-01-31T00:00:00Z' });
    expect(reads[0]).toEqual({ key: 'sites', params: { since: '2026-01-31T00:00:00Z' } });
    expect(r.watermark).toBe('2026-12-02T00:00:00Z');
    expect(r.watermark).toBe(r.as_of);
  });

  it('refuses a malformed since', async () => {
    const { s } = svc();
    await expect(s.rows(auth, 'sites', { since: '2026-01-31' })).rejects.toThrow();
    await expect(s.rows(auth, 'sites', { since: 'yesterday' })).rejects.toThrow();
  });

  it('answers the daily budget standing with the datasets list', async () => {
    let n = 0;
    const audits: unknown[] = [];
    const source: BiDatasetSource = {
      async list() { return [{ key: 'sites', group: 'g', title_en: 'Sites', title_ar: 'مواقع' }]; },
      async read() { return { as_of: '2026-12-02T00:00:00Z', truncated: false, columns: [], rows: [] }; },
    };
    const db = {
      tx: {
        $queryRaw: async () => (++n === 1 ? [{ cap: 1000 }] : [{ b: { budget: 500, used: 12 } }]),
        $executeRaw: async (q: unknown) => { audits.push(q); return 1; },
      },
    };
    const s = new BiFeedService(db as never, source, { forScope: async () => new Set<string>() } as never);
    const r = await s.datasets(auth);
    expect(r).toEqual({ datasets: [{ key: 'sites', group: 'g', title_en: 'Sites', title_ar: 'مواقع' }], row_cap: 1000, daily_budget: 500, daily_used: 12 });
  });

  it('still reads the full dataset with no since', async () => {
    const { s, reads } = svc();
    const r = await s.rows(auth, 'sites', {});
    expect(reads[0]).toEqual({ key: 'sites', params: {} });
    expect(r.rows.length).toBe(2);
  });
});
