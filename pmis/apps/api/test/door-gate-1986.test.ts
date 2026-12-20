import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';

/** Door rule (PR 1986): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const sqlOf = (base: string) => readFileSync(join(__dirname, '../../../db/sql', base), 'utf8');
const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1986)', () => {
  it('ask_features (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('3210_ask.sql');
    expect(mirrorOf('3210_ask')).toBe(s);
    expect(fn(s, 'ask_features')).toContain(READER);
  });
  it('ask_open (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('3210_ask.sql');
    expect(mirrorOf('3210_ask')).toBe(s);
    expect(fn(s, 'ask_open')).toContain(READER);
  });
  it('ask_model_config (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('3220_ask_stage_b.sql');
    expect(mirrorOf('3220_ask_stage_b')).toBe(s);
    expect(fn(s, 'ask_model_config')).toContain(READER);
  });
  it('ask_alert_digest (3230) is caller-scoped in the database, mirror identical, door block present', () => {
    const s = sqlOf('3230_ask_stage_c.sql');
    expect(mirrorOf('3230_ask_stage_c')).toBe(s);
    const body = fn(s, 'ask_alert_digest');
    expect(body).toContain('public.app_actor()');
    expect(body).toContain('n.user_id = v_actor');
    expect(s).toContain('REVOKE ALL ON FUNCTION public.ask_alert_digest(integer) FROM PUBLIC');
    expect(s).toContain('GRANT EXECUTE ON FUNCTION public.ask_alert_digest(integer) TO pmis_app');
  });
  it('ask complete (9939) doors are gated, mirror identical, experience validated', () => {
    const s = sqlOf('9939_ask_complete.sql');
    expect(mirrorOf('9939_ask_complete')).toBe(s);
    expect(fn(s, 'ask_features')).toContain(READER);
    expect(s).toContain("'experience'");
    expect(s).toContain("'writing'");
    expect(s).toContain("'voice'");
    expect(s).toContain('settings_registry');
    expect(s).toContain('ask_saved_chats');
  });
  it('ask_questions_today (3210 cap door) is actor-gated, mirror identical', () => {
    const s = sqlOf('3210_ask.sql');
    expect(fn(s, 'ask_questions_today')).toContain(ACTOR);
    expect(s).toContain('REVOKE ALL ON FUNCTION public.ask_questions_today() FROM PUBLIC');
  });
});
