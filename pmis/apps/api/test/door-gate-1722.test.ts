import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1722): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1722)', () => {
  it('rollup_values_for (reader) and rollup_defs_json (person) are gated in the database, mirror identical', () => {
    const s = sqlOf('1764_stored_rollups.sql');
    expect(mirrorOf('1764_stored_rollups')).toBe(s);
    expect(fn(s, 'rollup_values_for')).toContain(READER);
    expect(fn(s, 'rollup_defs_json')).toContain(ACTOR);
  });
  it('rollup_refresh (job=notification_policy) is gated in the database, mirror identical', () => {
    const s = sqlOf('1764_stored_rollups.sql');
    expect(mirrorOf('1764_stored_rollups')).toBe(s);
    expect(fn(s, 'rollup_refresh')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'notification_policy'");
  });
});
