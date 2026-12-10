import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client, type Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { beginAs, API, Api, makeUser, setCookies, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';
import {
  GRAPH_HOSTS, OAUTH_SECRET_RE, OutlookCalendarClient, assertProviderUrl, fromGoogleEvent, fromOutlookEvent, newOAuthSecrets, planPull, planPush, sha256Hex, toGoogleEvent, toOutlookEvent, upcomingFromGoogle, upcomingFromOutlook,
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

describe('calendar OAuth state secrets', () => {
  it('makes two independent random values and keeps only their hashes', () => {
    const a = newOAuthSecrets();
    const b = newOAuthSecrets();
    expect(a.state).toMatch(OAUTH_SECRET_RE);
    expect(a.binding).toMatch(OAUTH_SECRET_RE);
    expect(a.state).not.toBe(a.binding);
    expect(a.state).not.toBe(b.state);
    expect(a.stateHash).toBe(sha256Hex(a.state));
    expect(a.bindingHash).toBe(sha256Hex(a.binding));
    expect(a.stateHash).toMatch(/^[0-9a-f]{64}$/);
    // the old signed form (payload.signature) is not a valid state any more
    expect('eyJ1IjoieCJ9.c2ln').not.toMatch(OAUTH_SECRET_RE);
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

  const cfg = { clientId: 'id', clientSecret: 'secret', redirectUri: 'https://app.example/cb' };
  const answer = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  it('never sends the token to another host named by @odata.nextLink', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return answer({ value: [], '@odata.nextLink': 'https://evil.example/steal' });
    }) as unknown as typeof fetch;
    await expect(new OutlookCalendarClient(cfg, 'default', f).listEvents('tok', null)).rejects.toThrow(/another host/);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('https://graph.microsoft.com/');
  });

  it('refuses a delta link on another host instead of storing it', async () => {
    const f = (async () => answer({ value: [], '@odata.deltaLink': 'https://evil.example/delta' })) as unknown as typeof fetch;
    await expect(new OutlookCalendarClient(cfg, 'default', f).listEvents('tok', null)).rejects.toThrow(/another host/);
  });

  it('follows a nextLink on Graph and returns the delta link', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return urls.length === 1
        ? answer({ value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendar/events/delta?$skiptoken=p2' })
        : answer({ value: [], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendar/events/delta?$deltatoken=d1' });
    }) as unknown as typeof fetch;
    const r = await new OutlookCalendarClient(cfg, 'default', f).listEvents('tok', null);
    expect(urls).toHaveLength(2);
    expect(r.nextSyncToken).toBe('https://graph.microsoft.com/v1.0/me/calendar/events/delta?$deltatoken=d1');
  });

  it('does not use a stored sync token that points elsewhere: it starts a full read on Graph', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return answer({ value: [], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendar/events/delta?$deltatoken=d2' });
    }) as unknown as typeof fetch;
    await new OutlookCalendarClient(cfg, 'default', f).listEvents('tok', 'https://evil.example/delta?x=1');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toMatch(/^https:\/\/graph\.microsoft\.com\//);
  });
});

describe('calendar functions: single-use state and owner checks (migration 9162)', () => {
  /** Runs fn in a transaction that is always rolled back; `as(userId)` sets the signed-in actor the way a request does. */
  async function inTx(fn: (as: (uid: string | null) => Promise<void>) => Promise<void>): Promise<void> {
    await db.query('BEGIN');
    try {
      await fn(async (uid) => { await db.query(`SELECT set_config('app.user_id', $1, true)`, [uid ?? '']); });
    } finally {
      await db.query('ROLLBACK');
    }
  }
  /** A statement that must fail, inside a savepoint so the transaction survives. */
  async function fails(sql: string, params: unknown[] = []): Promise<string> {
    await db.query('SAVEPOINT s1');
    try {
      await db.query(sql, params);
    } catch (e) {
      await db.query('ROLLBACK TO SAVEPOINT s1');
      return (e as Error).message;
    }
    await db.query('RELEASE SAVEPOINT s1');
    throw new Error(`expected a failure: ${sql}`);
  }
  const take = async (state: string, binding: string | null): Promise<{ user_id: string; provider: string } | null> =>
    (await db.query('SELECT calendar_oauth_state_take($1::text, $2::text) AS j', [sha256Hex(state), binding === null ? null : sha256Hex(binding)])).rows[0].j;
  const start = (s: { stateHash: string; bindingHash: string }, provider = 'google'): Promise<unknown> =>
    db.query('SELECT calendar_oauth_state_start($1::text, $2::text, $3::text)', [s.stateHash, s.bindingHash, provider]);

  it('takes a state once, for the browser that started it', async () => {
    const u = await makeUser(db);
    await inTx(async (as) => {
      await as(u.id);
      const s = newOAuthSecrets();
      await start(s);
      await as(null); // the callback has no session
      expect(await take(s.state, s.binding)).toEqual({ user_id: u.id, provider: 'google' });
      expect(await take(s.state, s.binding)).toBeNull(); // single use
      expect(await take('nope', s.binding)).toBeNull();
    });
  });

  it('answers nothing for a missing or wrong binding, and burns the state', async () => {
    const u = await makeUser(db);
    await inTx(async (as) => {
      await as(u.id);
      const a = newOAuthSecrets();
      const b = newOAuthSecrets();
      await start(a);
      await start(b, 'outlook');
      await as(null);
      expect(await take(a.state, null)).toBeNull();
      expect(await take(a.state, a.binding)).toBeNull(); // already used by the failed try
      expect(await take(b.state, a.binding)).toBeNull(); // another browser's binding
      expect(await take(b.state, b.binding)).toBeNull();
    });
  });

  it('refuses an expired state', async () => {
    const u = await makeUser(db);
    await inTx(async (as) => {
      await as(u.id);
      const s = newOAuthSecrets();
      await start(s);
      const ttl = await db.query(`SELECT expires_at > clock_timestamp() + interval '9 minutes' AND expires_at <= clock_timestamp() + interval '10 minutes' AS ok FROM calendar_oauth_states WHERE state_hash = $1`, [s.stateHash]);
      expect(ttl.rows[0].ok).toBe(true); // ten minutes
      await db.query(`UPDATE calendar_oauth_states SET expires_at = clock_timestamp() - interval '1 second' WHERE state_hash = $1`, [s.stateHash]);
      await as(null);
      expect(await take(s.state, s.binding)).toBeNull();
    });
  });

  it('needs a signed-in actor to start, and keeps at most five open states per person', async () => {
    const u = await makeUser(db);
    await inTx(async (as) => {
      await as(null);
      expect(await fails('SELECT calendar_oauth_state_start($1::text, $2::text, $3::text)', [sha256Hex('a'), sha256Hex('b'), 'google'])).toMatch(/no signed-in actor/);
      await as(u.id);
      for (let i = 0; i < 7; i++) await start(newOAuthSecrets());
      const n = await db.query(`SELECT count(*)::int AS n FROM calendar_oauth_states WHERE user_id = $1`, [u.id]);
      expect(n.rows[0].n).toBe(5);
    });
  });

  it('keeps one person from reading or changing another person\'s connection, links and tasks', async () => {
    const a = await makeUser(db);
    const b = await makeUser(db);
    await inTx(async (as) => {
      await as(a.id);
      const id = '7d1c2f0e-4a53-4b8e-9f1a-0c2d3e4f5a6b';
      const saved = (await db.query(`SELECT calendar_connection_save($1::jsonb) AS j`, [JSON.stringify({
        id, provider: 'google', calendar_id: 'primary', access_token_enc: 'enc-a', refresh_token_enc: 'enc-r', enabled: true,
      })])).rows[0].j;
      expect(saved).toMatchObject({ id, provider: 'google', enabled: true });
      // the owner reads the tokens and the list; the task list answers for the caller only
      expect((await db.query(`SELECT calendar_connection_tokens($1::uuid) AS j`, [id])).rows[0].j).toMatchObject({ id, user_id: a.id, access_token_enc: 'enc-a' });
      expect((await db.query(`SELECT calendar_sync_tasks($1::uuid) AS j`, [a.id])).rows[0].j).toEqual([]);

      await as(b.id);
      expect((await db.query(`SELECT calendar_connection_tokens($1::uuid) AS j`, [id])).rows[0].j).toBeNull();
      expect((await db.query(`SELECT calendar_links_json($1::uuid) AS j`, [id])).rows[0].j).toEqual([]);
      expect(await fails(`SELECT calendar_sync_tasks($1::uuid)`, [a.id])).toMatch(/not the signed-in actor/);
      const task = (await db.query(`SELECT id FROM task_instances LIMIT 1`)).rows[0]?.id as string | undefined;
      if (task) {
        expect((await db.query(`SELECT calendar_link_upsert($1::uuid, $2::uuid, 'ev', now(), now(), NULL) AS j`, [id, task])).rows[0].j).toBeNull();
        await db.query(`SELECT calendar_link_delete($1::uuid, $2::uuid)`, [id, task]);
      }
      await db.query(`SELECT calendar_connection_mark($1::uuid, 'stolen', 'x')`, [id]);
      // another person cannot overwrite the connection through the save door either
      expect(await fails(`SELECT calendar_connection_save($1::jsonb)`, [JSON.stringify({ id, provider: 'google', calendar_id: 'primary', access_token_enc: 'evil' })])).toBeTruthy();
      const row = (await db.query(`SELECT access_token_enc, sync_token, last_error, user_id FROM calendar_connections WHERE id = $1`, [id])).rows[0];
      expect(row).toMatchObject({ access_token_enc: 'enc-a', sync_token: null, last_error: null, user_id: a.id });

      // no actor at all (a bare database session): every door refuses
      await as(null);
      for (const sql of [
        `SELECT calendar_connection_tokens('${id}'::uuid)`, `SELECT calendar_links_json('${id}'::uuid)`, `SELECT calendar_sync_tasks('${a.id}'::uuid)`,
        `SELECT calendar_link_delete('${id}'::uuid, '${id}'::uuid)`, `SELECT calendar_connection_mark('${id}'::uuid, NULL, NULL)`,
        `SELECT calendar_link_upsert('${id}'::uuid, '${id}'::uuid, 'ev', now(), now(), NULL)`,
      ]) expect(await fails(sql), sql).toMatch(/no signed-in actor|not the signed-in actor/);

      // the owner can still mark and delete
      await as(a.id);
      await db.query(`SELECT calendar_connection_mark($1::uuid, 'tok', NULL)`, [id]);
      expect((await db.query(`SELECT sync_token FROM calendar_connections WHERE id = $1`, [id])).rows[0].sync_token).toBe('tok');
    });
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
    await db.query("SELECT set_config('app.job_name', 'calendar_sync', true)");
    const internal = await db.query("SELECT calendar_sync_app_get('google') AS j");
    await db.query('ROLLBACK');
    expect(internal.rows[0].j.client_id).toBe('client-1');
    // a user-less session without the signed calendar_sync job context is refused, also for the application role with a plain setting
    const appRole = new Client({ connectionString: process.env.DATABASE_URL });
    await appRole.connect();
    try {
      for (const sql of ["SELECT calendar_sync_app_get('google')", 'SELECT calendar_due_connections()']) {
        await expect(appRole.query(sql)).rejects.toMatchObject({ code: '42501' });
        await appRole.query("SELECT set_config('app.job_name', 'calendar_sync', false)");
        await expect(appRole.query(sql)).rejects.toMatchObject({ code: '42501' });
        await appRole.query("SELECT set_config('app.job_name', '', false)");
      }
    } finally {
      await appRole.end();
    }
    expect((await admin.api.call('put', '/settings/calendar-sync/apps/other', { client_id: 'c1', client_secret: 'secret-2', reason: 'bad provider' })).status).toBe(422);
  });
});

describe('calendar sync callback: the state travels with its browser', () => {
  let app2: NestExpressApplication;
  beforeAll(async () => {
    const c = { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'https://app.example/api/v1/me/calendar-sync/callback' };
    app2 = await startApp({ calendar: { google: c, outlook: c } });
    // the administrator's switch is on (an environment client is used when none is stored in Settings)
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true'::jsonb) WHERE key = 'calendar.sync'`);
  });
  afterAll(async () => {
    await app2.close();
  });
  const cb = (ip: string, qs: string, cookie?: string): request.Test => {
    const r = request(app2.getHttpServer()).get(`${API}/me/calendar-sync/callback?${qs}`).set('X-Forwarded-For', ip);
    return cookie ? r.set('Cookie', cookie) : r;
  };

  it('hands out a random state and a bound cookie, and refuses a callback without the cookie, with another one, or twice', async () => {
    const a = await actor(app2, db, { level: 'entry', regions: [5] });
    const start = await a.api.call('post', '/me/calendar-sync/auth/google', {});
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    const state = new URL(start.body.url).searchParams.get('state') as string;
    expect(state).toMatch(OAUTH_SECRET_RE);
    const sc = setCookies(start).find((x) => x.startsWith('sham_calstate=')) as string;
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    expect(sc).toMatch(/Path=\/api\/v1\/me\/calendar-sync/);
    const binding = sc.split(';')[0]!.slice('sham_calstate='.length);
    const stored = await db.query(`SELECT state_hash, binding_hash FROM calendar_oauth_states WHERE user_id = $1`, [a.user.id]);
    expect(stored.rows).toEqual([{ state_hash: sha256Hex(state), binding_hash: sha256Hex(binding) }]);

    const ip = '10.77.1.1';
    expect((await cb(ip, `code=x&state=${state}`)).status).toBe(401); // no cookie: the state is burned
    expect((await cb(ip, `code=x&state=${state}`, `sham_calstate=${binding}`)).status).toBe(401); // used
    const other = newOAuthSecrets();
    const start2 = await a.api.call('post', '/me/calendar-sync/auth/outlook', {});
    const state2 = new URL(start2.body.url).searchParams.get('state') as string;
    expect((await cb(ip, `code=x&state=${state2}`, `sham_calstate=${other.binding}`)).status).toBe(401); // another browser's cookie
    expect((await cb(ip, 'code=x&state=garbage')).status).toBe(401);
    expect((await cb(ip, 'state=abc')).status).toBe(422);
  });

  it('limits the public callback per address', async () => {
    const ip = '10.77.2.2';
    let last = 0;
    for (let i = 0; i < 25; i++) last = (await cb(ip, 'code=x&state=garbage')).status;
    expect(last).toBe(429);
    expect((await cb('10.77.2.3', 'code=x&state=garbage')).status).toBe(401);
  });
});

describe('calendar worker doors guard (4252)', () => {
  it('requires the signed-in owner on the six doors (9162), and keeps enabled_connections job only (9365)', async () => {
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
    // migration 9162: a signed-in actor is required, and only the owner reaches the data
    for (const [q, a] of calls()) await expect(as(null, () => db.query(q, a))).rejects.toThrow(/signed-in actor/);
    for (const [q, a] of calls()) await as(owner.user.id, () => db.query(q, a));
    const tok = await as(owner.user.id, () => db.query('SELECT public.calendar_connection_tokens($1::uuid) AS r', [id]));
    expect(tok.rows[0].r.access_token_enc).toBe('enc-a');
    expect(tok.rows[0].r.sync_token).toBe('tok');
    // another user: no tokens, no links, no write (mark with another sync token changes nothing), no link written
    expect((await as(other.user.id, () => db.query('SELECT public.calendar_connection_tokens($1::uuid) AS r', [id]))).rows[0].r).toBeNull();
    expect((await as(other.user.id, () => db.query('SELECT public.calendar_links_json($1::uuid) AS r', [id]))).rows[0].r).toEqual([]);
    await expect(as(other.user.id, () => db.query('SELECT public.calendar_sync_tasks($1::uuid)', [owner.user.id]))).rejects.toThrow(/not the signed-in actor/);
    await as(other.user.id, () => db.query('SELECT public.calendar_connection_mark($1::uuid, $2::text, $3::text)', [id, 'evil', null]));
    await as(other.user.id, () => db.query('SELECT public.calendar_link_delete($1::uuid, $2::uuid)', [id, taskId]));
    expect((await as(other.user.id, () => db.query('SELECT public.calendar_link_upsert($1::uuid, $2::uuid, $3::text, now(), now(), $4::text) AS r', [id, taskId, 'ev', 'e']))).rows[0].r).toBeNull();
    const after = await as(owner.user.id, () => db.query('SELECT public.calendar_connection_tokens($1::uuid) AS r', [id]));
    expect(after.rows[0].r.sync_token).toBe('tok');
    // calendar_enabled_connections stays job only (9365): refused with an actor
    await expect(as(other.user.id, () => db.query('SELECT public.calendar_enabled_connections()'))).rejects.toThrow(/job only/);
  });
});
