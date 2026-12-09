import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 0849, contract 0.15.849: the tentative-holiday reminder days are a setting (calendar.tentative_reminder_days), written by a System Admin with a reason and audited. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('GET/PUT /settings/calendar/reminder-days', () => {
  it('reads the days (default 14), refuses a plain user and bad bodies, saves with a reason and audits it', async () => {
    const cur = await admin.api.call('get', '/settings/calendar/reminder-days');
    expect(cur.status).toBe(200);
    expect(typeof cur.body.reminder_days).toBe('number');
    const was = cur.body.reminder_days as number;
    expect((await plain.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 10, reason: 'Not allowed' })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 10 })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 0, reason: 'Too small' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 91, reason: 'Too large' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 10, reason: 'Extra key', x: 1 })).status).toBe(422);
    const ok = await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: 21, reason: 'Remind three weeks ahead' });
    expect(ok.status).toBe(200);
    expect(ok.body.reminder_days).toBe(21);
    expect((await plain.api.call('get', '/settings/calendar/reminder-days')).body.reminder_days).toBe(21);
    const rows = await db.query("SELECT reason FROM audit_log WHERE reason = 'Remind three weeks ahead' LIMIT 1");
    expect(rows.rowCount).toBe(1);
    const back = await admin.api.call('put', '/settings/calendar/reminder-days', { reminder_days: was, reason: 'Back to the default' });
    expect(back.status).toBe(200);
  });
});
