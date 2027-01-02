import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1918): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1918)', () => {
  it('channels_features (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('202701021418_msg_channels.sql');
    expect(mirrorOf('202701021418_msg_channels')).toBe(s);
    expect(fn(s, 'channels_features')).toContain(READER);
  });
  it('channels_open (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('202701021418_msg_channels.sql');
    expect(mirrorOf('202701021418_msg_channels')).toBe(s);
    expect(fn(s, 'channels_open')).toContain(READER);
  });
});
