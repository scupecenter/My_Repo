import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule (PR 2076): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";

describe('door rule gates (PR 2076)', () => {
  it('register_link_enforce_check (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('4081_link_enforce_guard.sql');
    expect(mirrorOf('4081_link_enforce_guard')).toBe(s);
    expect(fn(s, 'register_link_enforce_check')).toContain(READER);
  });
});
