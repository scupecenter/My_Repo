import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { googleProvider, microsoftProvider, ProviderError, type Http } from '../src/integrations/calendar-sync.providers';
import { Api, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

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
