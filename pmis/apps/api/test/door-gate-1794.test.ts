import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1794): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1794)', () => {
  it('bi_feed_audit_read (actor) is gated in the database, mirror identical', () => {
    const s = sqlOf('9474_bi_feed_audit_read_door.sql');
    expect(mirrorOf('9474_bi_feed_audit_read_door')).toBe(s);
    expect(s).toContain('app_actor() IS NULL');
  });
  it('bi_dataset_changed_emit (job=bi_feed) is gated in the database, mirror identical', () => {
    const s = sqlOf('1841_bi_dataset_changed_event.sql');
    expect(mirrorOf('1841_bi_dataset_changed_event')).toBe(s);
    expect(fn(s, 'bi_dataset_changed_emit')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed'");
  });
  it('1877/1878 re-apply the 1841/1842 door change as follow-ups (applied migrations are forward-only), mirrors identical', () => {
    const s1877 = sqlOf('1877_bi_dataset_changed_event.sql');
    expect(mirrorOf('1877_bi_dataset_changed_event')).toBe(s1877);
    expect(s1877).toContain("IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'bi_feed'");
    const s1878 = sqlOf('1878_bi_tombstones.sql');
    expect(mirrorOf('1878_bi_tombstones')).toBe(s1878);
    expect(s1878).toContain("IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') <> 'bi_feed'");
    expect(s1878).toContain('GRANT SELECT, UPDATE ON public.bi_tombstones TO pmis_reset_owner;');
  });
});
