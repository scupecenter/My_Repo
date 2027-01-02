import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** push_mark (9470): a definer function granted to the application role proves its caller inside the database (door rule). */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('push_mark door proof', () => {
  it('requires the signed web_push job with the IS DISTINCT FROM form', async () => {
    // ARC-19 wrap: push_mark is the caller-check wrapper, the original
    // door body lives in push_mark_arc19_core (EXECUTE revoked from app).
    const rows = (await db.query(
      `SELECT proname, prosrc FROM pg_proc WHERE proname IN ('push_mark', 'push_mark_arc19_core')`,
    )).rows as { proname: string; prosrc: string }[];
    const wrapper = rows.find((r) => r.proname === 'push_mark')?.prosrc ?? '';
    const core = rows.find((r) => r.proname === 'push_mark_arc19_core')?.prosrc ?? wrapper;
    if (core !== wrapper) expect(wrapper).toContain(`arc19_caller_check('push_mark')`);
    expect(core).toContain(`public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push'`);
    expect(core).toContain('push_mark: the signed web_push job context is required');
    expect(core).not.toContain(`->> 'job_name'`);
  });
});
