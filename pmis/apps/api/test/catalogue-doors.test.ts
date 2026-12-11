import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Catalogue readers (0921-0924) are signed-context doors: a signed-in person or a signed job, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (base: string) => {
  const stem = base.replace(/\.sql$/, '').replace(/^0+/, '');
  const dir = readdirSync(join(__dirname, '../prisma/migrations')).find((d) => d.replace(/^0+/, '').startsWith(stem) && d.endsWith(stem.slice(stem.indexOf('_'))));
  return readFileSync(join(__dirname, '../prisma/migrations', dir as string, 'migration.sql'), 'utf8');
};
const GATE = "IF public.app_actor() IS NULL";
const fn = (sql: string, name: string) => sql.slice(sql.indexOf(`FUNCTION ${name}`), sql.indexOf('END $$;', sql.indexOf(`FUNCTION ${name}`)));

describe('catalogue reader doors (0921-0924)', () => {
  it('entity_kinds_json refuses an unsigned caller, mirror identical', () => {
    const s = sqlOf('921_entity_kinds.sql');
    expect(mirrorOf('921_entity_kinds.sql')).toBe(s);
    expect(fn(s, 'entity_kinds_json')).toContain(GATE);
  });
  it('link_types_json refuses an unsigned caller, mirror identical', () => {
    const s = sqlOf('922_record_links.sql');
    expect(mirrorOf('922_record_links.sql')).toBe(s);
    expect(fn(s, 'link_types_json')).toContain(GATE);
  });
});
