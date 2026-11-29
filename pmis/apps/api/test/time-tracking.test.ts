import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Time tracking (migration 0830, N-056). Off by default; a System Admin turns it on (reason, step-up, If-Match, audited). Each person adds time by hand or runs one timer on a
 * task they can see, reads only their own entries, and a removed entry is hidden, never deleted. The suite puts the setting back to off.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let a: Actor;
let b: Actor;
let task: string;
let otherRegionTask: string;
const REASON = 'Time tracking for the field teams';
const OFF = { enabled: false, edit_days: 14, max_day_minutes: 960 };
const day = (offset = 0): string => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  task = await makeTask(db, await makeSite(db, 5), 'A1', 'entry');
  otherRegionTask = await makeTask(db, await makeSite(db, 6), 'A1', 'entry');
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'time.tracking'`, [JSON.stringify(OFF)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const settings = (who: Actor) => who.api.call('get', '/settings/time-tracking');
const setCfg = (who: Actor, body: unknown, tag?: string) => who.api.call('put', '/settings/time-tracking', body, tag === undefined ? {} : { 'If-Match': tag });

describe('time tracking (0830)', () => {
  it('is off by default, everyone reads the settings, only a System Admin edits, and a signed-out caller gets 401', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'time.tracking'`, [JSON.stringify(OFF)]);
    for (const [who, can] of [[a, false], [admin, true]] as [Actor, boolean][]) {
      const r = await settings(who);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ...OFF, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/time-tracking')).status).toBe(401);
    expect((await setCfg(a, { ...OFF, enabled: true, reason: REASON }, etag(await settings(a)))).status).toBe(403);
    expect((await a.api.call('post', '/time-entries', { task_id: task, work_date: day(), minutes: 30 })).status).toBe(409);
  });

  it('saves with a reason, If-Match and audit; refuses bad values and the same values again', async () => {
    const tag = etag(await settings(admin));
    expect((await setCfg(admin, { ...OFF, enabled: true, reason: REASON })).status).toBe(428);
    expect((await setCfg(admin, { enabled: true, edit_days: 0, max_day_minutes: 960, reason: REASON }, tag)).status).toBe(422);
    expect((await setCfg(admin, { enabled: true, edit_days: 14, max_day_minutes: 30, reason: REASON }, tag)).status).toBe(422);
    expect((await setCfg(admin, { enabled: true, edit_days: 14, max_day_minutes: 960, reason: 'x' }, tag)).status).toBe(422);
    const ok = await setCfg(admin, { enabled: true, edit_days: 14, max_day_minutes: 600, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ enabled: true, max_day_minutes: 600 });
    expect((await setCfg(admin, { enabled: true, edit_days: 14, max_day_minutes: 600, reason: REASON }, etag(ok))).status).toBe(409);
    const rows = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE action = 'time_tracking_update' AND entity_id = 'time.tracking' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ enabled: true, max_day_minutes: 600 });
  });

  it('adds time by hand within the day maximum and the edit window, on a visible task only', async () => {
    const d = day();
    const ok = await a.api.call('post', '/time-entries', { task_id: task, work_date: d, minutes: 120, note: 'site visit' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ minutes: 120, source: 'manual', running: false, note: 'site visit' });
    expect((await a.api.call('post', '/time-entries', { task_id: task, work_date: d, minutes: 500 })).status).toBe(422);
    expect((await a.api.call('post', '/time-entries', { task_id: task, work_date: day(-30), minutes: 10 })).status).toBe(422);
    expect((await a.api.call('post', '/time-entries', { task_id: task, work_date: day(5), minutes: 10 })).status).toBe(422);
    expect((await a.api.call('post', '/time-entries', { task_id: task, work_date: d, minutes: 0 })).status).toBe(422);
    expect((await a.api.call('post', '/time-entries', { task_id: otherRegionTask, work_date: d, minutes: 10 })).status).toBe(404);
  });

  it('runs one timer at a time, stops it with at least one minute, and keeps entries private', async () => {
    const s = await a.api.call('post', '/time-entries/start', { task_id: task, work_date: day() });
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ running: true, minutes: null, source: 'timer' });
    expect((await a.api.call('post', '/time-entries/start', { task_id: task, work_date: day() })).status).toBe(409);
    expect((await b.api.call('post', '/time-entries/stop', {})).status).toBe(404);
    const stop = await a.api.call('post', '/time-entries/stop', { note: 'done' });
    expect(stop.status).toBe(200);
    expect(stop.body.minutes).toBeGreaterThanOrEqual(1);
    expect(stop.body.running).toBe(false);
    const mine = await a.api.call('get', `/time-entries?from=${day(-7)}&to=${day(1)}`);
    expect(mine.body.items.length).toBeGreaterThanOrEqual(2);
    const theirs = await b.api.call('get', `/time-entries?from=${day(-7)}&to=${day(1)}`);
    expect(theirs.body.items).toEqual([]);
    expect((await a.api.call('get', `/time-entries?from=${day(-200)}&to=${day()}`)).status).toBe(422);
  });

  it('changes minutes of an own entry, never another person\'s, and removing hides the row (never deleted)', async () => {
    const mine = (await a.api.call('get', `/time-entries?from=${day(-7)}&to=${day(1)}`)).body.items.find((e: any) => e.source === 'manual');
    expect((await b.api.call('patch', `/time-entries/${mine.id}`, { minutes: 5 })).status).toBe(404);
    expect((await b.api.call('post', `/time-entries/${mine.id}/void`, {})).status).toBe(404);
    const upd = await a.api.call('patch', `/time-entries/${mine.id}`, { minutes: 60, note: 'shorter' });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ minutes: 60, note: 'shorter' });
    expect((await a.api.call('post', `/time-entries/${mine.id}/void`, {})).status).toBe(200);
    expect((await a.api.call('get', `/time-entries?from=${day(-7)}&to=${day(1)}`)).body.items.map((e: any) => e.id)).not.toContain(mine.id);
    const row = await q<{ is_active: boolean }>(db, `SELECT is_active FROM time_entries WHERE id = '${mine.id}'`);
    expect(row[0]?.is_active).toBe(false);
  });
});
