import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Migration 8104: the Technical Queries & Submittals SLA policy door and its hourly tick wiring. Off by default. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'tech_queries.policy'`);
  await db.end();
  await app.close();
});

const get = () => admin.api.call('get', '/settings/tech-queries-policy');
const put = (body: Record<string, unknown>, version: number) =>
  admin.api.call('put', '/settings/tech-queries-policy', { reason: 'Tech queries policy test', ...body }, { 'If-Match': `"${version}"` });

describe('tech queries policy door (8104)', () => {
  it('reads the off-by-default policy, saves it with If-Match, and the scan is wired into the hourly tick', async () => {
    const cur = await get();
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: false, review_sla_days: 14, warn_days: [3, 1], block_linked_task: true });
    const r = await put({ review_sla_days: 10, warn_days: [2] }, cur.body.version);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, review_sla_days: 10, warn_days: [2], version: cur.body.version + 1 });
    const tick = await db.query(`SELECT position('tech_queries_sla_scan' IN pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure)) > 0 AS wired`);
    expect(tick.rows[0].wired).toBe(true);
    const scan = await db.query(`SELECT tech_queries_sla_scan() AS n`);
    expect(scan.rows[0].n).toBe(0); // still off: the hourly scan writes nothing
    expect((await put({ review_sla_days: 14, warn_days: [3, 1] }, r.body.version)).status).toBe(200);
  });
  it('refuses bad values and a stale version', async () => {
    const cur = (await get()).body;
    expect((await put({ review_sla_days: 0 }, cur.version)).status).toBe(422);
    expect((await put({ warn_days: [91] }, cur.version)).status).toBe(422);
    expect((await put({ enabled: true }, cur.version - 1)).status).toBe(412);
    expect((await get()).body.enabled).toBe(false);
  });
});
