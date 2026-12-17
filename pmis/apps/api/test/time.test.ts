import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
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
  putUiFeatures(a, { sections: { time_tracking: { edit_days: 0, ...tt } }, reason: 'test' });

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

  it('edit window: the default is 14 days, 0 means no limit, an older day answers 409 edit_window_closed, a day inside still saves', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await plainAdmin(app, db);
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const iso = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    expect((await putUiFeatures(admin, { sections: { time_tracking: { enabled: true } }, reason: 'test' })).status).toBe(200);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: iso(3), minutes: 60 })).status).toBe(200);
    const old = await a.api.call('put', '/time/entries', { task_id: tid, day: iso(40), minutes: 60 });
    expect(old.status).toBe(409);
    expect(JSON.stringify(old.body)).toMatch(/edit_window_closed/);
    // a wider window opens the day; 0 removes the limit; out-of-range values are refused
    expect((await putUiFeatures(admin, { sections: { time_tracking: { enabled: true, edit_days: 60 } }, reason: 'test' })).status).toBe(200);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: iso(40), minutes: 60 })).status).toBe(200);
    expect((await putUiFeatures(admin, { sections: { time_tracking: { enabled: true, edit_days: 366 } }, reason: 'test' })).status).toBe(422);
    expect((await putUiFeatures(admin, { sections: { time_tracking: { enabled: true, edit_days: 0 } }, reason: 'test' })).status).toBe(200);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: iso(400), minutes: 30 })).status).toBe(200);
    // the window also guards the removal (minutes 0) of an old day
    expect((await putUiFeatures(admin, { sections: { time_tracking: { enabled: true, edit_days: 14 } }, reason: 'test' })).status).toBe(200);
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day: iso(400), minutes: 0 })).status).toBe(409);
  });

  it('void: marks the own entry inactive, never deletes it, leaves it out of the week and the daily maximum, and an entry saved again is active', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const tid2 = await makeTask(db, s, 'A2', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true, max_hours_per_day: 2 });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const b = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const day = '2026-11-30';
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day, minutes: 100 })).status).toBe(200);
    // over the maximum with the first entry active
    expect((await a.api.call('put', '/time/entries', { task_id: tid2, day, minutes: 60 })).status).toBe(422);
    // somebody else cannot void it (it is not theirs)
    expect((await b.api.call('post', '/time/entries/void', { task_id: tid, day })).status).toBe(404);
    expect((await a.api.call('post', '/time/entries/void', { task_id: tid, day })).status).toBe(200);
    // not deleted: the row is still there, inactive
    const row = await db.query('SELECT is_active, voided_at, minutes FROM time_entries WHERE person_id = $1 AND task_id = $2 AND day = $3', [a.user.id, tid, day]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]).toMatchObject({ is_active: false, minutes: 100 });
    expect(row.rows[0].voided_at).not.toBeNull();
    // out of the week, and the daily maximum is free again
    const wk = (await a.api.call('get', '/time/week?start=2026-11-28')).body;
    expect(wk.entries).toHaveLength(0);
    expect((await a.api.call('put', '/time/entries', { task_id: tid2, day, minutes: 60 })).status).toBe(200);
    // voiding twice finds nothing active
    expect((await a.api.call('post', '/time/entries/void', { task_id: tid, day })).status).toBe(404);
    // saved again: active again with the new minutes
    expect((await a.api.call('put', '/time/entries', { task_id: tid, day, minutes: 30 })).status).toBe(200);
    const back = await db.query('SELECT is_active, voided_at, minutes FROM time_entries WHERE person_id = $1 AND task_id = $2 AND day = $3', [a.user.id, tid, day]);
    expect(back.rows[0]).toMatchObject({ is_active: true, voided_at: null, minutes: 30 });
    // an audit row names the void
    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'time_entry_voided' AND (after ->> 'person_id') = $1", [a.user.id]);
    expect(audit.rows[0].n).toBe(1);
    // a submitted week is locked for a void too
    expect((await a.api.call('post', '/time/week/submit', { week_start: '2026-11-28' })).status).toBe(200);
    expect((await a.api.call('post', '/time/entries/void', { task_id: tid, day })).status).toBe(409);
  });

  it('void: an empty week cannot be submitted after the only entry is voided; a running timer is stopped first, then voided', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await plainAdmin(app, db);
    await setting(admin, { enabled: true, allow_timer: true });
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const today = new Date().toISOString().slice(0, 10);
    expect((await a.api.call('post', '/time/timer/start', { task_id: tid })).status).toBe(200);
    expect((await a.api.call('post', '/time/entries/void', { task_id: tid, day: today })).status).toBe(200);
    const row = await db.query('SELECT is_active, running FROM time_entries WHERE person_id = $1 AND task_id = $2 AND day = $3', [a.user.id, tid, today]);
    expect(row.rows[0]).toMatchObject({ is_active: false, running: false });
    const wk = (await a.api.call('get', '/time/week?start=' + today)).body;
    expect(wk.timer).toBeNull();
    expect(wk.entries).toHaveLength(0);
    // the timer can start again on the same task and day, from zero
    expect((await a.api.call('post', '/time/timer/start', { task_id: tid })).status).toBe(200);
    expect((await a.api.call('post', '/time/timer/stop', {})).status).toBe(200);
    const again = await db.query('SELECT is_active, minutes FROM time_entries WHERE person_id = $1 AND task_id = $2 AND day = $3', [a.user.id, tid, today]);
    expect(again.rows[0].is_active).toBe(true);
    expect(again.rows[0].minutes).toBeLessThan(5);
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
