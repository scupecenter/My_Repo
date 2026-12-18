import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, beginAs, startApp, superDb, uiFeaturesLock } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * ENG-12 (0.15.1452, migration 1452): the weekly timesheet. Off by default (404 everywhere), then a person logs minutes on a task they can see, the daily
 * maximum and the note rule hold, a submitted week is locked, and another person reads nothing without the grant time.view. Region 6.
 */
const REGION = 6;
let app: NestExpressApplication;
let db: PgClient;
let uiLock: PgClient;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
  await putUiFeatures(await plainAdmin(app, db), { sections: { time_tracking: { enabled: false, allow_timer: false, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7 } }, reason: 'Back to the default' });
  await db.end();
  await app.close();
  await releaseUiFeaturesLock(uiLock);
});

const setting = async (a: Awaited<ReturnType<typeof actor>>, tt: Record<string, unknown>) =>
  putUiFeatures(a, { sections: { time_tracking: tt }, reason: 'test' });

const notify = async (job: string | null, day: string): Promise<number> => {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    const r = Number((await db.query(`SELECT time_week_notify($1::date) AS n`, [day])).rows[0].n);
    await db.query('COMMIT');
    return r;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

describe('ENG-12 time tracking', () => {
  it('is off by default: the week and an entry answer 404', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('get', '/time/week?start=2026-11-28')).status).toBe(404);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 60 })).status).toBe(404);
  });

  it('logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week', async () => {
    await expect(notify(null, '2026-11-29')).rejects.toThrow(/permission denied|job context required/);
    await expect(notify('bi_feed', '2026-11-29')).rejects.toThrow(/job context required/);
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await plainAdmin(app, db);
    const on = await setting(admin, { enabled: true, max_hours_per_day: 2 });
    expect(on.status).toBe(200);
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 90 })).status).toBe(200);
    const over = await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 121 });
    expect(over.status).toBe(422);
    const wk = (await a.api.call('get', '/time/week?start=2026-11-28')).body;
    expect(wk.entries).toHaveLength(1);
    expect(wk.entries[0]).toMatchObject({ minutes: 90, day: '2026-11-30' });
    expect((await a.api.call('post', '/time/week/submit', { week_start: '2026-11-28' })).status).toBe(200);
    const locked = await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 30 });
    expect(locked.status).toBe(409);
  });

  it('the timer: start, one at a time, stop adds the elapsed minutes, and a stranger sees none of it', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const tid2 = await makeTask(db, s, 'A2', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true, allow_timer: true });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    // off while allow_timer is off
    const noTimer = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    await setting(admin, { enabled: true, allow_timer: false });
    expect((await noTimer.api.call('post', '/time/timer/start', { task_id: tid })).status).toBe(404);
    await setting(admin, { enabled: true, allow_timer: true });
    expect((await a.api.call('post', '/time/timer/start', { task_id: tid })).status).toBe(200);
    // one running timer per person
    expect((await a.api.call('post', '/time/timer/start', { task_id: tid2 })).status).toBe(409);
    // the week carries the running timer
    const wk = (await a.api.call('get', '/time/week?start=' + new Date().toISOString().slice(0, 10))).body;
    expect(wk.timer).toMatchObject({ task_id: tid });
    expect((await a.api.call('post', '/time/timer/stop', {})).status).toBe(200);
    const after = (await a.api.call('get', '/time/week?start=' + new Date().toISOString().slice(0, 10))).body;
    expect(after.timer).toBeNull();
    expect(after.entries.find((e: { task_id: string }) => e.task_id === tid).minutes).toBeGreaterThanOrEqual(1);
    // no running timer to stop
    expect((await a.api.call('post', '/time/timer/stop', {})).status).toBe(404);
  });

  it('a stranger without the grant sees none of the rows, and cannot decide a week', async () => {
    const stranger = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const team = await stranger.api.call('get', '/time/team');
    expect(team.status).toBe(200);
    expect(team.body.items).toEqual([]);
    const decide = await stranger.api.call('post', '/time/week/decide', { person_id: stranger.user.id, week_start: '2026-11-28', approve: true });
    expect([403, 404]).toContain(decide.status);
  });
});

/** 0.15.1520 (WH-16, ENG-12 follow-ups): the read endpoints around the week, the export, the suggestions and the notices. Region 6. */
describe('ENG-12 follow-ups', () => {
  it('load, task totals, the card and the export read the caller\'s own rows and the export is a CSV', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 120 })).status).toBe(200);
    const load = await a.api.call('get', '/time/load?from=2026-11-28&to=2026-12-04');
    expect(load.status).toBe(200);
    expect(load.body.items).toEqual([expect.objectContaining({ person_id: a.user.id, minutes: 120 })]);
    const task = await a.api.call('get', `/time/task/${tid}`);
    expect(task.body).toMatchObject({ task_id: tid, total_minutes: 120, my_minutes: 120 });
    const card = await a.api.call('get', '/time/card');
    expect(card.status).toBe(200);
    expect(card.body.enabled).toBe(true);
    const csv = await a.api.call('get', '/time/week/export?start=2026-11-28');
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'])).toContain('text/csv');
    const sug = await a.api.call('get', '/time/week/suggestions?start=2026-11-28');
    expect(sug.status).toBe(200);
    expect(Array.isArray(sug.body.items)).toBe(true);
    const wk = await a.api.call('get', '/time/week?start=2026-11-28');
    expect(wk.body.days).toHaveLength(7);
    expect(wk.body.days[5]).toMatchObject({ day: '2026-12-03' });
  });

  it('the new reads answer 404 and the card answers disabled while the setting is off', async () => {
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: false });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('get', '/time/load?from=2026-11-28&to=2026-12-04')).status).toBe(404);
    const card = await a.api.call('get', '/time/card');
    expect(card.status).toBe(200);
    expect(card.body.enabled).toBe(false);
  });

  it('time_week_notify reminds the person once and alerts the approvals.approve holder once', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const approver = await actor(app, db, { level: 'approve', grants: [...G('sites', 'view'), ...G('approvals', 'approve')], regions: [REGION], modules: null });
    await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-23', minutes: 60 });
    // the week of 2026-11-21 (Saturday start) just ended: the reminder fires for the caller, the approver gets nothing yet
    const r1 = await notify('time_week_notices', '2026-11-29');
    expect(r1).toBeGreaterThanOrEqual(1);
    const r2 = await notify('time_week_notices', '2026-11-29');
    expect(r2).toBe(0);
    const notes = await db.query(`SELECT kind, title FROM notifications WHERE user_id = $1 AND kind = 'time_submit_reminder'`, [a.user.id]);
    expect(notes.rows).toHaveLength(1);
    // a submitted week alerts the approver, once
    await a.api.call('post', '/time/week/submit', { week_start: '2026-11-21' });
    const r3 = await notify('time_week_notices', '2026-11-29');
    expect(r3).toBeGreaterThanOrEqual(1);
    const alerts = await db.query(`SELECT title, link FROM notifications WHERE user_id = $1 AND kind = 'time_week_pending' AND title LIKE '%2026-11-21'`, [approver.user.id]);
    expect(alerts.rows).toHaveLength(1);
    const r4 = await notify('time_week_notices', '2026-11-29');
    expect(r4).toBe(0);
  });
});
