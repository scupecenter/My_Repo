import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule (PR 1811): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */
const READER = "IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL";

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
    const s = sqlOf('1843_masked_fields.sql');
    expect(mirrorOf('1843_masked_fields')).toBe(s);
    expect(fn(s, 'masked_fields_for')).toContain(READER);
  });
  it('bi_tombstone_record (job=bi_feed) is gated in the database, mirror identical', () => {
    const s = sqlOf('1842_bi_tombstones.sql');
    expect(mirrorOf('1842_bi_tombstones')).toBe(s);
    expect(fn(s, 'bi_tombstone_record')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed'");
  });
});
