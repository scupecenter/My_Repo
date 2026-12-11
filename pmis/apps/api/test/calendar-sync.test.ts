import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';
import {
  GRAPH_HOSTS, assertProviderUrl, fromGoogleEvent, fromOutlookEvent, planPull, planPush, signState, toGoogleEvent, toOutlookEvent, verifyState,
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

describe('provider links followed with the Bearer token', () => {
  it('accepts https on the provider host only', () => {
    expect(assertProviderUrl('https://graph.microsoft.com/v1.0/me/calendar/events/delta?$skiptoken=abc', GRAPH_HOSTS, 't')).toContain('graph.microsoft.com');
    for (const bad of [
      'http://graph.microsoft.com/v1.0/x', 'https://graph.microsoft.com.evil.example/x', 'https://evil.example/graph.microsoft.com', 'https://graph.microsoft.com@evil.example/x',
      'https://user:pw@graph.microsoft.com/x', 'https://graph.microsoft.com:8443/x', 'ftp://graph.microsoft.com/x', '//graph.microsoft.com/x', 'not a url', '',
    ]) {
      expect(() => assertProviderUrl(bad, GRAPH_HOSTS, 't'), bad).toThrow();
    }
  });
});

describe('calendar_connection_save (4252)', () => {
  it('creates, updates by id, keeps stored tokens on a plain save, and refuses a duplicate calendar (no id/column clash)', async () => {
    const me = await actor(app, db, { level: 'entry', grants: [], regions: [5], modules: null });
    const save = async (item: Record<string, unknown>) => {
      await db.query('BEGIN');
      try {
        await beginAs(db, me.user.id);
        const r = await db.query('SELECT public.calendar_connection_save($1::jsonb) AS r', [JSON.stringify(item)]);
        await db.query('COMMIT');
        return r.rows[0].r as { id: string; display_name: string; enabled: boolean };
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      }
    };
    const first = await save({ provider: 'google', calendar_id: 'primary-clash-test', display_name: 'Work', access_token_enc: 'enc-a', refresh_token_enc: 'enc-r', enabled: true });
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    const again = await save({ id: first.id, provider: 'google', calendar_id: 'primary-clash-test', display_name: 'Renamed', enabled: false });
    expect(again).toMatchObject({ id: first.id, display_name: 'Renamed', enabled: false });
    const row = await db.query('SELECT access_token_enc, refresh_token_enc FROM calendar_connections WHERE id = $1', [first.id]);
    expect(row.rows[0]).toEqual({ access_token_enc: 'enc-a', refresh_token_enc: 'enc-r' });
    await expect(save({ provider: 'google', calendar_id: 'primary-clash-test', display_name: 'Dup' })).rejects.toThrow();
  });
});

describe('calendar worker doors guard (4252)', () => {
  it('lets the job (no actor) and the owner through, and refuses another user on tokens, mark, link upsert and link delete', async () => {
    const owner = await actor(app, db, { level: 'entry', grants: [], regions: [5], modules: null });
    const other = await actor(app, db, { level: 'entry', grants: [], regions: [5], modules: null });
    const as = async <T,>(uid: string | null, fn: () => Promise<T>): Promise<T> => {
      await db.query('BEGIN');
      try {
        if (uid) await beginAs(db, uid);
        const r = await fn();
        await db.query('COMMIT');
        return r;
      } catch (e) {
        await db.query('ROLLBACK');
        throw e;
      }
    };
    const id = (await as(owner.user.id, async () => (await db.query('SELECT public.calendar_connection_save($1::jsonb) AS r', [JSON.stringify({
      provider: 'google', calendar_id: 'guard-test', display_name: 'G', access_token_enc: 'enc-a', refresh_token_enc: 'enc-r', enabled: true })])).rows[0].r.id as string));
    const taskId = '22222222-2222-2222-2222-222222222222';
    const calls = (): [string, unknown[]][] => [
      ['SELECT public.calendar_connection_tokens($1::uuid)', [id]],
      ['SELECT public.calendar_connection_mark($1::uuid, $2::text, $3::text)', [id, 'tok', null]],
      ['SELECT public.calendar_link_delete($1::uuid, $2::uuid)', [id, taskId]],
      ['SELECT public.calendar_links_json($1::uuid)', [id]],
      ['SELECT public.calendar_sync_tasks($1::uuid)', [owner.user.id]],
    ];
    for (const who of [null, owner.user.id]) {
      for (const [q, a] of calls()) await as(who, () => db.query(q, a));
    }
    for (const [q, a] of calls()) await expect(as(other.user.id, () => db.query(q, a))).rejects.toThrow(/job only/);
    await expect(as(other.user.id, () => db.query('SELECT public.calendar_enabled_connections()'))).rejects.toThrow(/job only/);
    await expect(as(other.user.id, () => db.query('SELECT public.calendar_link_upsert($1::uuid, $2::uuid, $3::text, now(), now(), $4::text)', [id, taskId, 'ev', 'e']))).rejects.toThrow(/job only/);
    const tok = await as(null, () => db.query('SELECT public.calendar_connection_tokens($1::uuid) AS r', [id]));
    expect(tok.rows[0].r.access_token_enc).toBe('enc-a');
  });
});
