import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1811): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1811)', () => {
  it('ai_cfg (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('1661_ai_foundation.sql');
    expect(mirrorOf('1661_ai_foundation')).toBe(s);
    expect(fn(s, 'ai_cfg')).toContain(READER);
  });
  it('ai_cfg (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('1662_ai_retention.sql');
    expect(mirrorOf('1662_ai_retention')).toBe(s);
    expect(fn(s, 'ai_cfg')).toContain(READER);
  });
  it('masked_fields_for (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('4901_masked_fields.sql');
    expect(mirrorOf('4901_masked_fields')).toBe(s);
    expect(fn(s, 'masked_fields_for')).toContain(READER);
  });
  it('bi_tombstone_record (job=bi_feed) is gated in the database, mirror identical', () => {
    const s = sqlOf('1842_bi_tombstones.sql');
    expect(mirrorOf('1842_bi_tombstones')).toBe(s);
    expect(fn(s, 'bi_tombstone_record')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed'");
  });
});
