import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/auth/auth.types';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';
import { BiFeedService } from '../src/bi/bi-feed.service';
import { BiODataService } from '../src/bi/bi-odata.service';
import { BI_METRIC_DICTIONARY } from '../src/bi/bi-metric-dictionary';
import { maskRun } from '../src/common/masked-fields.service';

const auth = {} as AuthContext;
const masked = (fields: string[]) => ({ forScope: async () => new Set<string>(fields) }) as never;

function svc(fields: string[]) {
  const source: BiDatasetSource = {
    async list() {
      return [{ key: 'staff', group: 'hr', title_en: 'Staff', title_ar: 'الموظفون' }];
    },
    async read() {
      return {
        as_of: '2026-12-02T00:00:00Z',
        truncated: false,
        columns: [{ code: 'name', label_en: 'Name', kind: 'text' as const }, { code: 'salary', label_en: 'Salary', kind: 'number' as const }],
        rows: [{ name: 'A', salary: 1000 }, { name: 'B', salary: 2000 }],
      };
    },
  };
  const db = { tx: { $queryRaw: async () => [{ cap: 1000 }], $executeRaw: async () => 1 } };
  return { s: new BiFeedService(db as never, source, masked(fields)) };
}

describe('field masking (migration 1843)', () => {
  it('maskRun omits the masked columns and row keys, and leaves a run with none untouched', () => {
    const run = { as_of: 'x', truncated: false, columns: [{ code: 'a' }, { code: 'b' }], rows: [{ a: 1, b: 2 }] };
    expect(maskRun(run, new Set(['b']))).toEqual({ as_of: 'x', truncated: false, columns: [{ code: 'a' }], rows: [{ a: 1 }] });
    expect(maskRun(run, new Set())).toBe(run);
  });

  it('omits a masked field from the feed rows and columns, never a placeholder', async () => {
    const { s } = svc(['salary']);
    const r = await s.rows(auth, 'staff', {});
    expect(r.columns.map((c) => c.code)).toEqual(['name']);
    expect(r.rows).toEqual([{ name: 'A' }, { name: 'B' }]);
    expect(JSON.stringify(r.rows)).not.toContain('salary');
  });

  it('serves every column when nothing is masked', async () => {
    const { s } = svc([]);
    const r = await s.rows(auth, 'staff', {});
    expect(r.columns.length).toBe(2);
    expect(r.rows[0]).toEqual({ name: 'A', salary: 1000 });
  });

  it('drops a masked metric from the dictionary and keeps the others', async () => {
    const { s } = svc(['salary']);
    BI_METRIC_DICTIONARY.push({ dataset: 'staff', metrics: [
      { code: 'name', description_en: 'Name', description_ar: 'الاسم' },
      { code: 'salary', description_en: 'Pay', description_ar: 'الأجر', unit: 'LYD' },
    ] });
    try {
      const e = (await s.dictionary(auth)).entries.find((x) => x.key === 'staff');
      expect(e?.metrics.map((m) => m.code)).toEqual(['name']);
    } finally {
      BI_METRIC_DICTIONARY.pop();
    }
  });

  it('omits a masked field at all three OData sites: $metadata, the entity set and $count filters never see it', async () => {
    const source: BiDatasetSource = {
      async list() {
        return [{ key: 'staff', group: 'hr', title_en: 'Staff', title_ar: 'الموظفون' }];
      },
      async read() {
        return {
          as_of: '2026-12-02T00:00:00Z',
          truncated: false,
          columns: [{ code: 'name', label_en: 'Name', kind: 'text' as const }, { code: 'salary', label_en: 'Salary', kind: 'number' as const }],
          rows: [{ name: 'A', salary: 1000 }, { name: 'B', salary: 2000 }],
        };
      },
    };
    const db = { tx: { $queryRaw: async () => [{ cap: 1000 }], $executeRaw: async () => 1 } };
    const s = new BiODataService(db as never, source, masked(['salary']));
    const BASE = 'https://w.example/api/v1/bi/odata';
    const xml = await s.metadata(auth);
    expect(xml).toContain('<Property Name="name"');
    expect(xml).not.toContain('salary');
    const set = (await s.entitySet(auth, 'staff', {}, BASE)) as { value: Record<string, unknown>[] };
    expect(set.value.map((r) => r.name)).toEqual(['A', 'B']);
    expect(JSON.stringify(set.value)).not.toContain('salary');
    await expect(s.count(auth, 'staff', { $filter: 'salary gt 1500' })).rejects.toThrow();   // the masked column does not exist for a filter
    expect(await s.count(auth, 'staff', {})).toBe('2');
  });
});
