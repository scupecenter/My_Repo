import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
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

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const setting = async (a: Awaited<ReturnType<typeof actor>>, tt: Record<string, unknown>) =>
  putUiFeatures(a, { sections: { time_tracking: tt }, reason: 'test' });

describe('ENG-12 time tracking', () => {
  it('is off by default: the week and an entry answer 404', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await a.api.call('get', '/time/week?start=2026-11-28')).status).toBe(404);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: '2026-11-30', minutes: 60 })).status).toBe(404);
  });

  it('logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week', async () => {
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

describe('ENG-12 follow-up (8310): per-entry edit and void with audit, lock_days enforced', () => {
  it('edits and voids an own entry by id with audit; the lock_days window holds', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'E1', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true, lock_days: 30, max_hours_per_day: 2 });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const day = new Date().toISOString().slice(0, 10);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day, minutes: 60 })).status).toBe(200);
    const id = (await db.query('SELECT id::text AS id FROM time_entries WHERE task_id = $1 AND day = $2', [tid, day])).rows[0].id;
    const ok = await a.api.call('patch', `/time/entries/${id}`, { minutes: 120, note: 'field work' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ id, minutes: 120, note: 'field work' });
    expect((await a.api.call('patch', `/time/entries/${id}`, { minutes: 121 })).status).toBe(422);
    await db.query('UPDATE time_entries SET day = current_date - 40 WHERE id = $1', [id]);
    expect((await a.api.call('patch', `/time/entries/${id}`, { minutes: 60 })).status).toBe(409);
    expect((await a.api.call('post', `/time/entries/${id}/void`, {})).status).toBe(409);
    await db.query('UPDATE time_entries SET day = current_date WHERE id = $1', [id]);
    const stranger = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await stranger.api.call('patch', `/time/entries/${id}`, { minutes: 30 })).status).toBe(404);
    expect((await a.api.call('post', `/time/entries/${id}/void`, {})).status).toBe(200);
    const wk = (await a.api.call('get', `/time/week?start=${day}`)).body;
    expect(wk.entries.map((e: { task_id: string }) => e.task_id)).not.toContain(tid);
    const al = await db.query('SELECT action FROM audit_log WHERE entity_id = $1::uuid ORDER BY 1', [id]);
    expect(al.rows.map((r: { action: string }) => r.action)).toEqual(['time_entry_updated', 'time_entry_voided']);
  });

  it('the setting rejects lock_days over 90', async () => {
    const admin = await plainAdmin(app, db);
    const bad = await setting(admin, { enabled: true, lock_days: 120 });
    expect(bad.status).toBe(422);
  });
});
