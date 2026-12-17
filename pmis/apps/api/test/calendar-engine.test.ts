import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbCale } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 3150 (ENG-28), contract 0.15.3150: one shared calendar engine behind the setting calendar.engine (off by default). Off, the escalation count
 * and the dashboard calendar are what they were. On, the escalation counts with the default calendar (holidays taken out). Its own database
 * (TEST_DATABASE_URL_CALE): it switches the setting and adds a holiday to the default calendar.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CALE as string });
  db = await superDbCale();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const wd = async (a: string, b: string): Promise<number> => (await db.query('SELECT notif_escalation_wd($1::date, $2::date, ARRAY[1,2,3,4,5]) AS n', [a, b])).rows[0].n as number;

describe('GET/PUT /settings/calendar/engine', () => {
  it('is off by default, refuses a plain user, a missing reason and a stale tag, and audits the switch', async () => {
    const cur = await plain.api.call('get', '/settings/calendar/engine');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect(cur.body.can_edit).toBe(false);
    const ad = await admin.api.call('get', '/settings/calendar/engine');
    expect(ad.body.can_edit).toBe(true);
    const v = ad.body.version as number;
    expect((await plain.api.call('put', '/settings/calendar/engine', { enabled: true, reason: 'Not allowed' }, { 'If-Match': `"${v}"` })).status).toBe(403);
    expect((await admin.api.call('put', '/settings/calendar/engine', { enabled: true, reason: 'No tag here' })).status).toBe(428);
    expect((await admin.api.call('put', '/settings/calendar/engine', { enabled: true }, { 'If-Match': `"${v}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/calendar/engine', { enabled: true, reason: 'Stale tag here' }, { 'If-Match': `"${v + 9}"` })).status).toBe(412);
    expect((await admin.api.call('put', '/settings/calendar/engine', { enabled: false, reason: 'Already off here' }, { 'If-Match': `"${v}"` })).status).toBe(409);
    expect((await admin.api.call('put', '/settings/calendar/engine', { enabled: true, reason: 'Extra key', x: 1 }, { 'If-Match': `"${v}"` })).status).toBe(422);
  });

  it('changes the escalation count only when the engine is on, and the dashboard calendar flags equal the engine', async () => {
    // Monday 2031-03-03 to Friday 2031-03-07, the start day not counted, weekend Friday and Saturday (the default calendar). Legacy count with the policy days Monday to Friday:
    // Tuesday to Friday = 4, holidays ignored. Engine: Tuesday to Thursday = 3, and 2 with a holiday on Wednesday 2031-03-05.
    await db.query(`INSERT INTO holidays (calendar_id, date, name, kind, tentative) VALUES (cal_default(), DATE '2031-03-05', 'ENG-28 test holiday', 'national', false) ON CONFLICT DO NOTHING`);
    expect(await wd('2031-03-03', '2031-03-07')).toBe(4);
    const off = await admin.api.call('get', '/settings/calendar/engine');
    const on = await admin.api.call('put', '/settings/calendar/engine', { enabled: true, reason: 'Count holidays in escalation' }, { 'If-Match': `"${off.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    // the version is an etag (a hash of the row), not a counter: it changes with the write but does not rise
    expect(on.body.version).not.toBe(off.body.version);
    expect(await wd('2031-03-03', '2031-03-07')).toBe(2);
    expect(await wd('2031-03-07', '2031-03-03')).toBe(0);
    expect(await wd('2031-03-03', '2031-03-03')).toBe(0);
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'calendar_engine_update' AND reason = 'Count holidays in escalation'");
    expect(audit.rows[0].n).toBe(1);
    // The dashboard calendar: the same flags either way, equal to the engine.
    await db.query('BEGIN');
    await db.query('SELECT dash_build_cal()');
    const bad = await db.query('SELECT count(*)::int AS n FROM _dcal WHERE is_wd IS DISTINCT FROM cal_is_workday(d, cal_default())');
    const total = await db.query('SELECT count(*)::int AS n, count(*) FILTER (WHERE d = DATE \'2031-03-05\' AND is_wd)::int AS hol FROM _dcal');
    await db.query('COMMIT');
    expect(bad.rows[0].n).toBe(0);
    expect(total.rows[0].n).toBeGreaterThan(5000);
    expect(total.rows[0].hol).toBe(0);
    const cur = await admin.api.call('get', '/settings/calendar/engine');
    const back = await admin.api.call('put', '/settings/calendar/engine', { enabled: false, reason: 'Back to the earlier count' }, { 'If-Match': `"${cur.body.version}"` });
    expect(back.status).toBe(200);
    expect(await wd('2031-03-03', '2031-03-07')).toBe(4);
  });
});
