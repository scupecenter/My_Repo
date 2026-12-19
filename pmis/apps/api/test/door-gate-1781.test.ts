import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1781): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1781)', () => {
  it('entity_kinds_json (actor) is gated in the database, mirror identical', () => {
    const s = sqlOf('1671_entity_kinds.sql');
    expect(mirrorOf('1671_entity_kinds')).toBe(s);
    expect(fn(s, 'entity_kinds_json')).toContain(ACTOR);
  });
  it('link_types_json (actor) is gated in the database, mirror identical', () => {
    const s = sqlOf('1672_record_links.sql');
    expect(mirrorOf('1672_record_links')).toBe(s);
    expect(fn(s, 'link_types_json')).toContain(ACTOR);
  });
  it('file_sources_json (actor) is gated in the database, mirror identical', () => {
    const s = sqlOf('1680_file_sources.sql');
    expect(mirrorOf('1680_file_sources')).toBe(s);
    expect(fn(s, 'file_sources_json')).toContain(ACTOR);
  });
});
