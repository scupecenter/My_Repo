import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Catalogue readers (0921-0924) are signed-context doors: a signed-in person or a signed job, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const has = (base: string) => existsSync(join(__dirname, '../../db/sql', base));
const mirrorOf = (base: string) => {
  const stem = base.replace(/\.sql$/, '').replace(/^0+/, '');
  const dir = readdirSync(join(__dirname, '../prisma/migrations')).find((d) => d.replace(/^0+/, '').startsWith(stem) && d.endsWith(stem.slice(stem.indexOf('_'))));
  return readFileSync(join(__dirname, '../prisma/migrations', dir as string, 'migration.sql'), 'utf8');
};
const GATE = "IF public.app_actor() IS NULL";
const fn = (sql: string, name: string) => sql.slice(sql.indexOf(`FUNCTION ${name}`), sql.indexOf('END $$;', sql.indexOf(`FUNCTION ${name}`)));

describe('catalogue reader doors (0921-0924)', () => {
  it('entity_kinds_json refuses an unsigned caller, mirror identical', () => {
    if (!has('921_entity_kinds.sql')) return;
    const s = sqlOf('921_entity_kinds.sql');
    expect(mirrorOf('921_entity_kinds.sql')).toBe(s);
    expect(fn(s, 'entity_kinds_json')).toContain(GATE);
  });
  it('link_types_json refuses an unsigned caller, mirror identical', () => {
    if (!has('922_record_links.sql')) return;
    const s = sqlOf('922_record_links.sql');
    expect(mirrorOf('922_record_links.sql')).toBe(s);
    expect(fn(s, 'link_types_json')).toContain(GATE);
  });
  it('entity_kind_def and record_links_raw refuse an unsigned caller, the tables stay definer-only', () => {
    if (!has('921_entity_kinds.sql') || !has('922_record_links.sql')) return;
    expect(fn(sqlOf('921_entity_kinds.sql'), 'entity_kind_def')).toContain(GATE);
    expect(fn(sqlOf('922_record_links.sql'), 'record_links_raw')).toContain(GATE);
    expect(sqlOf('921_entity_kinds.sql')).not.toMatch(/GRANT SELECT ON public\.entity_kinds TO pmis_app/);
    expect(sqlOf('922_record_links.sql')).not.toMatch(/GRANT SELECT ON public\.record_links TO pmis_app/);
  });
  it('file_sources_json refuses an unsigned caller, mirror identical', () => {
    if (!has('923_file_sources.sql')) return;
    const s = sqlOf('923_file_sources.sql');
    expect(mirrorOf('923_file_sources.sql')).toBe(s);
    expect(fn(s, 'file_sources_json')).toContain(GATE);
  });
  it('entity_features_json refuses an unsigned caller and an unsigned job, mirror identical', () => {
    if (!has('924_entity_features.sql')) return;
    const s = sqlOf('924_entity_features.sql');
    expect(mirrorOf('924_entity_features.sql')).toBe(s);
    expect(fn(s, 'entity_features_json')).toContain("IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL");
  });
});
