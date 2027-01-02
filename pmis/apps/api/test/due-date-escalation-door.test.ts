import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Migration 9886: the due-date escalation policy door and its hourly tick wiring. Off by default; email/push stay off. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = value || '{"enabled": false}'::jsonb WHERE key = 'due_dates.escalation'`);
  await db.end();
  await app.close();
});

const get = () => admin.api.call('get', '/settings/due-date-escalation');
const put = (body: Record<string, unknown>, version: number) =>
  admin.api.call('put', '/settings/due-date-escalation', { reason: 'Due date escalation test', ...body }, { 'If-Match': `"${version}"` });

describe('due date escalation door (9886)', () => {
  it('reads the off-by-default policy, saves it with If-Match, and the scan is wired into the hourly tick', async () => {
    const cur = await get();
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: false, overdue_days: [1, 3, 7], escalate_after_days: 3, channels: { in_app: true, email: false, push: false } });
    const r = await put({ overdue_days: [2, 5], quiet_start: 23 }, cur.body.version);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, overdue_days: [2, 5], quiet_start: 23, version: cur.body.version + 1 });
    // ARC-19 wrap: the tick body may live in notif_policy_tick_arc19_core.
    const tick = await db.query(`SELECT position('due_date_escalation_scan' IN pg_get_functiondef(coalesce(to_regprocedure('public.notif_policy_tick_arc19_core(timestamptz)'), 'public.notif_policy_tick(timestamptz)'::regprocedure))) > 0 AS wired`);
    expect(tick.rows[0].wired).toBe(true);
    const scan = await db.query(`SELECT due_date_escalation_scan() AS n`);
    expect(scan.rows[0].n).toBe(0); // still off: the hourly scan writes nothing
    expect((await put({ overdue_days: [1, 3, 7], quiet_start: 22 }, r.body.version)).status).toBe(200);
  });
  it('refuses external channels, bad values and a stale version', async () => {
    const cur = (await get()).body;
    expect((await put({ channels: { in_app: true, email: true, push: false } }, cur.version)).status).toBe(422);
    expect((await put({ quiet_start: 24 }, cur.version)).status).toBe(422);
    expect((await put({ enabled: true }, cur.version - 1)).status).toBe(412);
    expect((await get()).body.enabled).toBe(false);
  });
});
