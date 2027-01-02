import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { googleProvider, microsoftProvider, ProviderError, type Http } from '../src/integrations/calendar-sync.providers';
import { Api, startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** N-087 (contract 0.15.1620, migration 1620): two-way calendar sync. The provider calls are answered by a fake; nothing leaves the test. */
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

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fake = (answers: Response[], seen: { url: string; method: string; body: string }[]): Http => async (url, init) => {
  seen.push({ url, method: String(init.method), body: typeof init.body === 'string' ? init.body : '' });
  return answers.shift() ?? reply(500);
};

describe('providers (fake HTTP)', () => {
  it('google: makes the app calendar, pushes an all-day event and reads the main calendar', async () => {
    const seen: { url: string; method: string; body: string }[] = [];
    const p = googleProvider(fake([reply(200, { id: 'cal1' }), reply(200, { id: 'ev1' }), reply(200, { items: [{ id: 'x', summary: 'Meeting', start: { date: '2026-12-02' }, end: { date: '2026-12-04' } }] })], seen));
    expect(await p.ensureCalendar('tok', null)).toBe('cal1');
    expect(await p.upsert('tok', 'cal1', null, { title: 'S1 Install', date: '2026-12-01' })).toBe('ev1');
    expect(seen[1]!.body).toContain('"date":"2026-12-02"');
    const list = await p.list('tok', '2026-12-01', '2027-01-30');
    expect(list).toEqual([{ id: 'x', title: 'Meeting', starts_on: '2026-12-02', ends_on: '2026-12-03' }]);
  });
  it('microsoft: reads an all-day event with an end at midnight as ending the day before', async () => {
    const seen: { url: string; method: string; body: string }[] = [];
    const p = microsoftProvider(fake([reply(200, { value: [{ id: 'm', subject: 'Leave', isAllDay: true, start: { dateTime: '2026-12-03T00:00:00' }, end: { dateTime: '2026-12-05T00:00:00' } }] })], seen));
    expect(await p.list('tok', '2026-12-01', '2027-01-30')).toEqual([{ id: 'm', title: 'Leave', starts_on: '2026-12-03', ends_on: '2026-12-04' }]);
  });
  it('a revoked grant is an auth error and carries no body', async () => {
    const p = googleProvider(fake([reply(400, { error: 'invalid_grant', error_description: 'secret-ish' })], []));
    const e = await p.refresh('id', 'secret', 'refresh').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect((e as ProviderError).code).toBe('auth');
    expect(String((e as ProviderError).message)).not.toContain('secret');
  });
});

describe('calendar sync doors', () => {
  it('is off by default; a person sees no connection and no events; a wrong state saves nothing', async () => {
    expect((await new Api(app).raw('get', '/me/calendar-sync')).status).toBe(401);
    const a = await actor(app, db, { level: 'entry', regions: [7] });
    const st = await a.api.call('get', '/me/calendar-sync');
    expect(st.status).toBe(200);
    expect(st.body.enabled).toBe(false);
    expect(st.body.accounts).toEqual([]);
    expect((await a.api.call('get', '/me/calendar-sync/events')).body.items).toEqual([]);
    expect((await a.api.call('post', '/me/calendar-sync/google/connect', {})).status).toBe(404);
    const cb = await a.api.raw('get', '/me/calendar-sync/callback?code=abc&state=bad');
    expect(cb.status).toBe(302);
    expect(String(cb.headers.location)).toContain('calendar_sync=failed');
    expect((await a.api.call('get', '/settings/calendar-sync')).status).toBe(403);
    const n = await db.query('SELECT count(*)::int AS n FROM calendar_sync_accounts');
    expect(n.rows[0].n).toBe(0);
  });
  it('the worker doors refuse a call outside the job context', async () => {
    await expect(db.query("SELECT calendar_sync_claim(5)")).rejects.toThrow(/job only/);
  });
});

describe('providers: meetings, invitees, reminder, connection test (fake HTTP)', () => {
  const meeting = {
    title: 'Site review', date: '2026-12-20', starts_at: '2026-12-20T09:00:00Z', ends_at: '2026-12-20T10:00:00Z',
    description: 'Weekly\nhttps://meet.example.test/x', location: 'Site office',
    attendees: [{ email: 'a@example.test', name: 'A', optional: false }, { email: 'b@example.test', name: null, optional: true }],
    reminder_minutes: 15, send_invites: true,
  };
  it('google: a timed meeting carries invitees, a reminder and sendUpdates=all', async () => {
    const seen: { url: string; method: string; body: string }[] = [];
    const p = googleProvider(fake([reply(200, { id: 'ev9' })], seen));
    expect(await p.upsert('tok', 'cal1', null, meeting)).toBe('ev9');
    expect(seen[0]!.url).toContain('sendUpdates=all');
    const b = JSON.parse(seen[0]!.body);
    expect(b.start.dateTime).toBe('2026-12-20T09:00:00Z');
    expect(b.attendees).toEqual([{ email: 'a@example.test', displayName: 'A', optional: false }, { email: 'b@example.test', optional: true }]);
    expect(b.reminders.overrides).toContainEqual({ method: 'popup', minutes: 15 });
    expect(b.location).toBe('Site office');
  });
  it('microsoft: a timed meeting carries invitees and reminderMinutesBeforeStart; no reminder turns it off', async () => {
    const seen: { url: string; method: string; body: string }[] = [];
    const p = microsoftProvider(fake([reply(200, { id: 'm9' }), reply(200, { id: 'm9' })], seen));
    await p.upsert('tok', 'cal1', null, meeting);
    const b = JSON.parse(seen[0]!.body);
    expect(b.isAllDay).toBe(false);
    expect(b.attendees[0]).toEqual({ emailAddress: { address: 'a@example.test', name: 'A' }, type: 'required' });
    expect(b.attendees[1].type).toBe('optional');
    expect(b.isReminderOn).toBe(true);
    expect(b.reminderMinutesBeforeStart).toBe(15);
    await p.upsert('tok', 'cal1', 'm9', { ...meeting, reminder_minutes: null, attendees: [], send_invites: false });
    const b2 = JSON.parse(seen[1]!.body);
    expect(b2.isReminderOn).toBe(false);
    expect(b2.attendees).toEqual([]);
  });
  it('pull keeps timed detail, organizer and invitee count (conflict/dedup inputs)', async () => {
    const p = googleProvider(fake([reply(200, { items: [{ id: 'x1', summary: 'Outside', location: 'Room 2', organizer: { email: 'boss@example.test' }, attendees: [{}, {}], start: { dateTime: '2026-12-21T08:00:00Z' }, end: { dateTime: '2026-12-21T09:00:00Z' } }] })], []));
    const list = await p.list('tok', '2026-12-21', '2027-01-01');
    expect(list[0]).toMatchObject({ starts_at: '2026-12-21T08:00:00Z', location: 'Room 2', organizer: 'boss@example.test', attendees: 2 });
  });
  it('connection test probes the provider and the account; a provider refusal is an error, never a body', async () => {
    const seen: { url: string; method: string; body: string }[] = [];
    const g = googleProvider(fake([reply(200, { issuer: 'https://accounts.google.com' }), reply(200, { items: [] })], seen));
    await g.probe();
    await g.probeAccount('tok');
    expect(seen[0]!.url).toContain('.well-known/openid-configuration');
    expect(seen[1]!.url).toContain('calendarList');
    const down = microsoftProvider(fake([reply(503, { error: 'secret-ish' })], []));
    const e = await down.probe().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(String((e as ProviderError).message)).not.toContain('secret');
  });
});

describe('calendar sync completion doors (9944)', () => {
  it('activation without a provider client is refused naming the missing client; test and clear are admin only', async () => {
    const a = await actor(app, db, { level: 'entry', regions: [7] });
    expect((await a.api.call('post', '/settings/calendar-sync/apps/google/test', {})).status).toBe(403);
    expect((await a.api.call('delete', '/settings/calendar-sync/apps/google', { reason: 'clear it please' })).status).toBe(403);
    expect((await a.api.call('post', '/me/calendar-sync/google/test', {})).status).toBe(404);
    expect((await a.api.call('post', '/me/calendar-sync/google/sync', {})).status).toBe(404);
    const admin = await plainAdmin(app, db);
    const put = await admin.api.call('put', '/settings/calendar-sync', {
      enabled: true, poll_minutes: 15, push: true, pull: true, pull_days: 60,
      meetings: true, invitees: true, reminder_minutes: 15, reason: 'Turn on without a client',
    });
    expect(put.status).toBe(422);
    expect(JSON.stringify(put.body)).toContain('client');
    const test = await admin.api.call('post', '/settings/calendar-sync/apps/google/test', {});
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(false);
    expect(test.body.code).toBe('not_configured');
    expect(JSON.stringify(test.body)).not.toContain('secret_enc');
    const st = await admin.api.call('get', '/settings/calendar-sync');
    expect(st.body.enabled).toBe(false);
    expect(st.body.meetings).toBe(true);
    expect(st.body.reminder_minutes).toBe(15);
    expect(st.body.conflict_policy).toBe('workspace_wins');
  });
});
