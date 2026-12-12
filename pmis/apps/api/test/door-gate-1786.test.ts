import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1786): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1786)', () => {
  it('ai_retention_tick (job=ai_retention) is gated in the database, mirror identical', () => {
    const s = sqlOf('1662_ai_retention.sql');
    expect(mirrorOf('1662_ai_retention')).toBe(s);
    expect(fn(s, 'ai_retention_tick')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'ai_retention'");
  });
});
