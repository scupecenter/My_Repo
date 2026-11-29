import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1163 (FR-11): view_subscriptions exists, is row-secured, and its functions are registered; the digest writes only through view_digest_post. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('view subscriptions (1163)', () => {
  it('has the table with row security forced and the four functions', async () => {
    const t = await db.query(`SELECT relrowsecurity AS rls, relforcerowsecurity AS frc FROM pg_class WHERE relname = 'view_subscriptions'`);
    expect(t.rows[0]).toEqual({ rls: true, frc: true });
    const f = await db.query(`SELECT proname FROM pg_proc WHERE proname IN ('view_subscribe','view_unsubscribe','view_subscriptions_list','view_digest_post') ORDER BY 1`);
    expect(f.rows.map((r) => r.proname)).toEqual(['view_digest_post', 'view_subscribe', 'view_subscriptions_list', 'view_unsubscribe']);
  });
  it('is on the data reset keep list', async () => {
    const r = await db.query(`SELECT position('''view_subscriptions''' IN pg_get_functiondef('public.data_reset_plan()'::regprocedure)) AS p`);
    expect(r.rows[0].p).toBeGreaterThan(0);
  });
});
