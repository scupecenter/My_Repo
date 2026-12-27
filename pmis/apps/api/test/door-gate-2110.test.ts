import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule: these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";

describe('door rule gates (2110 channels)', () => {
  it('channels_features (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('2110_msg_channels.sql');
    expect(mirrorOf('2110_msg_channels')).toBe(s);
    expect(fn(s, 'channels_features')).toContain(READER);
  });
  it('channels_open (reader) is gated in the database, mirror identical', () => {
    const s = sqlOf('2110_msg_channels.sql');
    expect(mirrorOf('2110_msg_channels')).toBe(s);
    expect(fn(s, 'channels_open')).toContain(READER);
  });
});
