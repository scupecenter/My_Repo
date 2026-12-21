import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule (PR 1981): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";
const ACTOR = 'IF public.app_actor() IS NULL THEN';

describe('door rule gates (PR 1981)', () => {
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
  it('admin_set_ask_features (writer) is actor-gated in the database', () => {
    const s = sqlOf('3220_ask_stage_b.sql');
    expect(fn(s, 'admin_set_ask_features')).toContain(ACTOR);
  });
  it('ask_model_config (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('3220_ask_stage_b.sql');
    expect(mirrorOf('3220_ask_stage_b')).toBe(s);
    expect(fn(s, 'ask_model_config')).toContain(READER);
  });
});
