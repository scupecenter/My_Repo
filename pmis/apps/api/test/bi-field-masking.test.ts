import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../src/auth/auth.types';
import type { BiDatasetSource } from '../src/bi/bi-dataset-source';
import { BiFeedService } from '../src/bi/bi-feed.service';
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
});
