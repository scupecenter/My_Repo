import { describe, expect, it } from 'vitest';
import { fn, mirrorOf, sqlOf } from './door-gate-helpers';

/** Door rule (PR 1786): these doors prove a signed person, a signed job or the named job inside the database, and the Prisma mirror stays byte-identical. */

describe('door rule gates (PR 1786)', () => {
  it('ai_retention_tick (job=ai_retention) is gated in the database, mirror identical', () => {
    const s = sqlOf('1662_ai_retention.sql');
    expect(mirrorOf('1662_ai_retention')).toBe(s);
    expect(fn(s, 'ai_retention_tick')).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'ai_retention'");
  });
});
