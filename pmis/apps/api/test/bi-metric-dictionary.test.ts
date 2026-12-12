import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/auth/auth.types';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';
import { BiFeedService } from '../src/bi/bi-feed.service';

const auth = {} as AuthContext;

function svc(keys: string[]) {
  const source: BiDatasetSource = {
    async list() {
      return keys.map((key) => ({ key, group: 'g', title_en: key, title_ar: key }));
    },
    async read() {
      return { as_of: '2026-12-02T00:00:00Z', truncated: false, columns: [], rows: [] };
    },
  };
  const db = {
    tx: {
      $queryRaw: async () => [{ cap: 1000 }],
      $executeRaw: async () => 1,
    },
  };
  return { s: new BiFeedService(db as never, source, { forScope: async () => new Set<string>() } as never) };
}

describe('BI metric dictionary', () => {
  it('serves every dataset with an empty metric list until the dictionary grows one', async () => {
    const { s } = svc(['sites', 'sites__deletes', 'orders']);
    const r = await s.dictionary(auth);
    expect(r.entries.map((e) => e.key)).toEqual(['sites', 'sites__deletes', 'orders']);
    expect(r.entries.every((e) => Array.isArray(e.metrics) && e.metrics.length === 0)).toBe(true);
  });

  it('marks the dataset that has a __deletes companion', async () => {
    const { s } = svc(['sites', 'sites__deletes', 'orders']);
    const r = await s.dictionary(auth);
    expect(r.entries.find((e) => e.key === 'sites')?.deletes).toBe(true);
    expect(r.entries.find((e) => e.key === 'orders')?.deletes).toBe(false);
  });

  it('passes the gate like every read', async () => {
    const source: BiDatasetSource = { async list() { return []; }, async read() { throw new Error('no'); } };
    const db = { tx: { $queryRaw: async () => { throw new Error('rate_limited'); }, $executeRaw: async () => 1 } };
    const s = new BiFeedService(db as never, source, { forScope: async () => new Set<string>() } as never);
    await expect(s.dictionary(auth)).rejects.toThrow('rate_limited');
  });
});
