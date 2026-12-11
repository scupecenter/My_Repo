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
    const src = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'push_mark'`)).rows[0].prosrc as string;
    expect(src).toContain(`public.app_ctx_get('job_name') IS DISTINCT FROM 'web_push'`);
    expect(src).toContain('push_mark: the signed web_push job context is required');
    expect(src).not.toContain(`->> 'job_name'`);
  });
});
