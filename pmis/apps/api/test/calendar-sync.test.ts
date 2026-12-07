import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import {
  fromGoogleEvent, fromOutlookEvent, planPull, planPush, signState, toGoogleEvent, toOutlookEvent, upcomingFromGoogle, upcomingFromOutlook, verifyState,
  type ExternalEvent, type SyncLink, type SyncTask,
} from '../src/calendar/calendar-providers';

/** Contract 0.15.4252 (migration 4252): two-way Google/Outlook calendar sync for task planned dates. */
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

const task = (over: Partial<SyncTask> = {}): SyncTask => ({
  id: '11111111-1111-1111-1111-111111111111', site_code: 'S1', task_code: 'T1', name_en: 'Pour concrete',
  stage_code: 'ST1', state: 'open', planned_date: '2026-12-10', updated_at: '2026-12-05T10:00:00.000Z', ...over,
});
const link = (over: Partial<SyncLink> = {}): SyncLink => ({
  task_id: '11111111-1111-1111-1111-111111111111', external_event_id: 'ev-1',
  external_updated_at: '2026-12-05T10:00:00.000Z', local_updated_at: '2026-12-05T10:00:00.000Z', ...over,
});
const ext = (over: Partial<ExternalEvent> = {}): ExternalEvent => ({
  external_id: 'ev-1', task_id: '11111111-1111-1111-1111-111111111111', date: '2026-12-11',
  updated_at: '2026-12-05T11:00:00.000Z', deleted: false, ...over,
});

describe('calendar event mapping', () => {
  it('writes all-day Google events with the task marker and reads them back', () => {
    const body = toGoogleEvent(task());
    expect(body.start).toEqual({ date: '2026-12-10' });
    expect(body.end).toEqual({ date: '2026-12-11' });
    expect((body.extendedProperties as { private: { pmis_task_id: string } }).private.pmis_task_id).toBe(task().id);
    const back = fromGoogleEvent({ id: 'ev-1', summary: 'x', start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, updated: '2026-12-05T11:00:00.000Z', extendedProperties: { private: { pmis_task_id: task().id } } });
    expect(back).toEqual({ external_id: 'ev-1', task_id: task().id, date: '2026-12-10', updated_at: '2026-12-05T11:00:00.000Z', deleted: false });
    // an event without our marker is never ours
    expect(fromGoogleEvent({ id: 'ev-9', start: { date: '2026-12-10' }, updated: '2026-12-05T11:00:00.000Z' })).toBeNull();
  });

  it('writes all-day Outlook events with the task marker and reads them back', () => {
    const body = toOutlookEvent(task());
    expect(body.isAllDay).toBe(true);
    expect(body.start).toEqual({ dateTime: '2026-12-10T00:00:00', timeZone: 'UTC' });
    const props = body.singleValueExtendedProperties as { id: string; value: string }[];
    expect(props[0]!.value).toBe(task().id);
    const back = fromOutlookEvent({ id: 'ev-2', start: { dateTime: '2026-12-10T00:00:00', timeZone: 'UTC' }, lastModifiedDateTime: '2026-12-05T11:00:00.0000000', singleValueExtendedProperties: [{ id: props[0]!.id, value: task().id }] });
    expect(back?.date).toBe('2026-12-10');
    expect(back?.task_id).toBe(task().id);
    expect(fromOutlookEvent({ id: 'ev-9', start: { dateTime: '2026-12-10T00:00:00' } })).toBeNull();
  });
});

describe('calendar sync planning', () => {
  it('pushes new dated tasks, locally changed dates, and deletes links whose task lost its date', () => {
    const t1 = task();
    const t2 = task({ id: '22222222-2222-2222-2222-222222222222', planned_date: '2026-12-12', updated_at: '2026-12-05T12:00:00.000Z' });
    const t3 = task({ id: '33333333-3333-3333-3333-333333333333', planned_date: null });
    const plan = planPush([t1, t2, t3], [link({ task_id: t2.id, external_event_id: 'ev-2', local_updated_at: '2026-12-05T12:00:00.000Z' }), link({ task_id: t3.id, external_event_id: 'ev-3' })]);
    expect(plan.create.map((t) => t.id)).toEqual([t1.id]);
    expect(plan.update).toEqual([]);
    expect(plan.delete.map((l) => l.external_event_id)).toEqual(['ev-3']);
    // a locally changed date pushes an update (same instant in another spelling is not a change)
    const changed = planPush([task({ updated_at: '2026-12-05T10:00:00+00:00' })], [link()]);
    expect(changed.update).toEqual([]);
    const reallyChanged = planPush([task({ updated_at: '2026-12-05T13:00:00.000Z' })], [link()]);
    expect(reallyChanged.update).toHaveLength(1);
  });

  it('pulls an external change only when the task is untouched, and records a conflict otherwise', () => {
    const applied = planPull([ext()], [link()], [task()]);
    expect(applied.apply).toEqual([{ task_id: task().id, date: '2026-12-11' }]);
    expect(applied.conflicts).toEqual([]);
    // unchanged outside: nothing to do (same instant in another spelling)
    const quiet = planPull([ext({ updated_at: '2026-12-05T10:00:00+00:00' })], [link()], [task()]);
    expect(quiet.apply).toEqual([]);
    // both sides changed: conflict, local wins
    const conflict = planPull([ext()], [link()], [task({ updated_at: '2026-12-05T12:00:00.000Z' })]);
    expect(conflict.apply).toEqual([]);
    expect(conflict.conflicts).toEqual([{ task_id: task().id, external_date: '2026-12-11' }]);
    // a deleted event clears the date when the task is untouched
    const cleared = planPull([ext({ deleted: true, date: null })], [link()], [task()]);
    expect(cleared.apply).toEqual([{ task_id: task().id, date: null }]);
    // an event with no link is never adopted
    expect(planPull([ext({ task_id: '99999999-9999-9999-9999-999999999999' })], [link()], [task()]).apply).toEqual([]);
  });
});

describe('calendar OAuth state', () => {
  it('round-trips and rejects tampering', () => {
    const state = signState('test-context-key', 'user-1', 'google', 'nonce-1');
    expect(verifyState('test-context-key', state)).toEqual({ userId: 'user-1', provider: 'google' });
    expect(verifyState('test-context-key', `${state.slice(0, -2)}aa`)).toBeNull();
    expect(verifyState('other-key', state)).toBeNull();
    expect(verifyState('test-context-key', 'garbage')).toBeNull();
  });
});

describe('calendar sync endpoints', () => {
  it('needs a session, and refuses to start without provider configuration', async () => {
    expect((await new Api(app).raw('get', '/me/calendar-sync')).status).toBe(401);
    const a = await actor(app, db, { level: 'entry', regions: [5] });
    expect((await a.api.call('get', '/me/calendar-sync')).body.items).toEqual([]);
    const start = await a.api.call('post', '/me/calendar-sync/auth/google', {});
    expect(start.status).toBe(409);
    expect((await new Api(app).raw('get', '/me/calendar-sync/callback?code=x&state=y')).status).toBe(401);
  });
});

describe('own events for the My Work overlay (0.15.4259)', () => {
  it('maps Google events: all-day end is exclusive, our own copies and cancelled events are left out', () => {
    expect(upcomingFromGoogle({ id: 'g1', summary: 'Site visit', start: { date: '2026-12-10' }, end: { date: '2026-12-12' } })).toEqual({ id: 'g1', title: 'Site visit', starts_on: '2026-12-10', ends_on: '2026-12-11' });
    expect(upcomingFromGoogle({ id: 'g2', start: { dateTime: '2026-12-10T09:00:00+02:00' }, end: { dateTime: '2026-12-10T10:00:00+02:00' } })).toEqual({ id: 'g2', title: '(no title)', starts_on: '2026-12-10', ends_on: '2026-12-10' });
    expect(upcomingFromGoogle({ id: 'g3', start: { date: '2026-12-10' }, end: { date: '2026-12-11' }, extendedProperties: { private: { pmis_task_id: 'x' } } })).toBeNull();
    expect(upcomingFromGoogle({ id: 'g4', status: 'cancelled', start: { date: '2026-12-10' } })).toBeNull();
  });
  it('maps Outlook events the same way', () => {
    expect(upcomingFromOutlook({ id: 'o1', subject: 'Review', isAllDay: true, start: { dateTime: '2026-12-10T00:00:00.0000000' }, end: { dateTime: '2026-12-12T00:00:00.0000000' } })).toEqual({ id: 'o1', title: 'Review', starts_on: '2026-12-10', ends_on: '2026-12-11' });
    expect(upcomingFromOutlook({ id: 'o2', isCancelled: true, start: { dateTime: '2026-12-10T08:00:00' } })).toBeNull();
    expect(upcomingFromOutlook({ id: 'o3', start: { dateTime: '2026-12-10T08:00:00' }, end: { dateTime: '2026-12-10T09:00:00' }, singleValueExtendedProperties: [{ id: 'String {7b5e2c11-4252-4d17-8000-000000000001} Name pmis_task_id', value: 'x' }] })).toBeNull();
  });
});

describe('calendar sync admin settings (0.15.4259)', () => {
  it('is off by default, refuses a person without admin rights, and needs If-Match and a reason', async () => {
    const a = await actor(app, db, { level: 'entry', regions: [5] });
    expect((await a.api.call('get', '/settings/calendar-sync')).status).toBe(403);
    const list = await a.api.call('get', '/me/calendar-sync');
    expect(list.body.enabled).toBe(false);
    expect((await a.api.call('get', '/me/calendar-sync/events')).body.items).toEqual([]);

    const admin = await plainAdmin(app, db, true);
    const got = await admin.api.call('get', '/settings/calendar-sync');
    expect(got.status).toBe(200);
    expect(got.body.enabled).toBe(false);
    const body = { enabled: true, poll_minutes: 30, push: true, pull: true, pull_days: 30, reason: 'turn it on' };
    expect((await admin.api.call('put', '/settings/calendar-sync', body)).status).toBe(428);
    expect((await admin.api.call('put', '/settings/calendar-sync', { ...body, reason: 'x' }, { 'If-Match': String(got.headers.etag) })).status).toBe(422);
    const ok = await admin.api.call('put', '/settings/calendar-sync', body, { 'If-Match': String(got.headers.etag) });
    expect(ok.status).toBe(200);
    expect(ok.body.enabled).toBe(true);
    expect((await admin.api.call('put', '/settings/calendar-sync', body, { 'If-Match': String(got.headers.etag) })).status).toBe(412);
  });

  it('stores a client secret encrypted and never returns it', async () => {
    const admin = await plainAdmin(app, db, true);
    const r = await admin.api.call('put', '/settings/calendar-sync/apps/google', { client_id: 'client-1', client_secret: 'secret-value-1', reason: 'set the client' });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('secret-value-1');
    const rows = await db.query('SELECT client_id, client_secret_enc FROM calendar_sync_apps WHERE provider = $1', ['google']);
    expect(rows.rows[0].client_id).toBe('client-1');
    expect(rows.rows[0].client_secret_enc).not.toContain('secret-value-1');
    // the encrypted secret is released to the internal context only: a signed-in session (a non-admin and an admin alike) is refused
    const person = await actor(app, db, { level: 'entry', regions: [5] });
    for (const uid of [person.user.id, admin.user.id]) {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.user_id', $1, true)", [uid]);
      await expect(db.query("SELECT calendar_sync_app_get('google')")).rejects.toThrow(/job only/);
      await db.query('ROLLBACK');
    }
    await db.query('BEGIN');
    const internal = await db.query("SELECT calendar_sync_app_get('google') AS j");
    await db.query('ROLLBACK');
    expect(internal.rows[0].j.client_id).toBe('client-1');
    expect((await admin.api.call('put', '/settings/calendar-sync/apps/other', { client_id: 'c1', client_secret: 'secret-2', reason: 'bad provider' })).status).toBe(422);
  });
});
