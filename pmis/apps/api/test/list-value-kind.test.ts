import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * State kind on list values (migration 1498): the five kinds are the same list in the database check, the API
 * schema and the web helper, and the API reads and returns the column. Pure checks, no database.
 */
const api = join(__dirname, '..');
const sql = readFileSync(join(api, 'prisma', 'migrations', '1498_list_value_kind', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(api, '..', '..', 'db', 'sql', '1498_list_value_kind.sql'), 'utf8');
const catalogues = readFileSync(join(api, 'src', 'registers', 'list-catalogues.service.ts'), 'utf8');
const registers = readFileSync(join(api, 'src', 'registers', 'registers.service.ts'), 'utf8');
const webKinds = readFileSync(join(api, '..', 'web', 'src', 'lib', 'stateKind.ts'), 'utf8');
const KINDS = ['open', 'wait', 'done', 'late', 'lock'];
const quoted = (list: string[]) => list.map((k) => `"${k}"`).join(', ');

describe('list value state kind', () => {
  it('the db/sql mirror is byte-identical to the migration', () => {
    expect(mirror).toBe(sql);
  });

  it('the column is nullable and the database check allows exactly the five kinds', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS kind text');
    expect(sql).toContain(`CHECK (kind IS NULL OR kind IN (${KINDS.map((k) => `'${k}'`).join(', ')}))`);
  });

  it('the API schema accepts the same five kinds, nullable and optional', () => {
    expect(catalogues).toContain(`kind: z.enum([${quoted(KINDS)}]).nullable().optional()`);
  });

  it('the web helper lists the same five kinds in the same order', () => {
    expect(webKinds).toContain(`STATE_KINDS: StateKind[] = [${KINDS.map((k) => `'${k}'`).join(', ')}]`);
  });

  it('both services read the column and return it', () => {
    expect(catalogues).toContain('v.colour, v.kind, v.is_default');
    expect(catalogues).toContain('kind: v.kind');
    expect(registers).toContain('colour, kind FROM list_values');
    expect(registers).toContain('kind?: string | null');
  });
});
