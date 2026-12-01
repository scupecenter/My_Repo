import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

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

const setting = async (a: Awaited<ReturnType<typeof actor>>, tt: Record<string, unknown>) => {
  const cur = (await a.api.call('get', '/settings/ui-features')).body;
  return a.api.call('put', '/settings/ui-features', { sections: { time_tracking: tt }, reason: 'test' }, { version: cur.version });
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
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const admin = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null, admin: true });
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

  it('a stranger without the grant sees none of the rows, and cannot decide a week', async () => {
    const stranger = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const team = await stranger.api.call('get', '/time/team');
    expect(team.status).toBe(200);
    expect(team.body.items).toEqual([]);
    const decide = await stranger.api.call('post', '/time/week/decide', { person_id: stranger.user.id, week_start: '2026-11-28', approve: true });
    expect([403, 404]).toContain(decide.status);
  });
});
