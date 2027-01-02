import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule (PR 1794): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */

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
});
