import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// Chat search (migration 8068, contract 0.15.9863; design docs/spec/connect-search.md): one door over my threads and channels,
// exact pass first then a marked fuzzy pass, filters, keyset paging, and the guarded settings door. OFF by default.
// Stacked on the M1/M2 + FT-10 + 8067 chain (2100/2110/4256/8056/8067).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave both switches as the seed left them: files that assume the closed defaults (messages.test.ts) run after this one.
  await msgOff().catch(() => undefined);
  await searchOff().catch(() => undefined);
  await app.close();
  await db.end();
});

interface Quad { a: TestUser; b: TestUser; c: TestUser; d: TestUser; aApi: Api; bApi: Api; cApi: Api; dApi: Api }
async function quad(): Promise<Quad> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  const d = await makeUser(db, { assigned: true });
  return { a, b, c, d, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b), cApi: await loggedIn(app, c), dApi: await loggedIn(app, d) };
}

const FEATURES_ON = { enabled: true, allow_edit: true, allow_delete: true, allow_forward: true, show_read_state: true };
const SEARCH_ON = { enabled: true, fuzzy: true, max_results: 25, min_query_length: 2, search_archived_channels: false };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const msgOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const searchOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.search'`, [JSON.stringify({ ...SEARCH_ON, ...over })]);
const searchOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.search'`);
const channelsOn = () => db.query(`UPDATE settings SET value = '{"enabled": true, "max_members": 50, "member_add": "creator_admin", "allow_rename": true, "allow_archive": true}'::jsonb, updated_at = now() WHERE key = 'channels.features'`);

interface Thread { id: string; original: { id: string }; replies: { id: string }[] }
const startThread = async (api: Api, to: TestUser, body = 'hello search world') => {
  // Messaging is a shared switch that parallel files flip; make sure it is on right before the start, and retry
  // once if a parallel file switched it off in between (the test is about search, not the messaging switch).
  await msgOn();
  let r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Search thread', body });
  if (r.status === 403) {
    await msgOn();
    r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Search thread', body });
  }
  expect(r.status).toBe(201);
  return r.body as Thread;
};

interface Hit { message_id: string; thread_id: string; thread_subject: string; body: string; ranges: [number, number][]; fuzzy: boolean }
interface SearchPage { hits: Hit[]; next_cursor: string | null; fuzzy: boolean }

beforeAll(msgOn);

describe('the connect.features.search switch', () => {
  it('is off by default: the door refuses, the features read shows enabled false, the settings read shows enabled false', async () => {
    await searchOff();
    const q = await quad();
    expect((await q.aApi.call('get', '/messages/search/features')).body.enabled).toBe(false);
    expect((await q.aApi.call('get', '/settings/connect-search')).body.enabled).toBe(false);
    const r = await q.aApi.call('get', '/messages/search?q=hello');
    expect(r.status).toBe(403);
    await searchOn();
  });
});

describe('the exact pass', () => {
  it('finds my threads only: a non-participant sees nothing, the hit carries ranges and the thread subject', async () => {
    await searchOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b, 'the quarterly lantern report');
    const hit = await q.aApi.call('get', '/messages/search?q=lantern');
    expect(hit.status).toBe(200);
    const page = hit.body as SearchPage;
    expect(page.hits.map((h) => h.message_id)).toContain(th.original.id);
    const mine = page.hits.find((h) => h.message_id === th.original.id)!;
    expect(mine.thread_subject).toBe('Search thread');
    expect(mine.ranges.length).toBeGreaterThan(0);
    expect(page.fuzzy).toBe(false);
    const forD = await q.dApi.call('get', '/messages/search?q=lantern');
    expect((forD.body as SearchPage).hits).toHaveLength(0);
  });

  it('folds Arabic and Latin letters in the exact pass', async () => {
    await searchOn();
    const q = await quad();
    await startThread(q.aApi, q.b, 'اجتماع طرابلس غداً');
    const hit = await q.bApi.call('get', `/messages/search?q=${encodeURIComponent('طرابلس')}`);
    expect((hit.body as SearchPage).hits.length).toBeGreaterThan(0);
  });

  it('composes filters: thread, sender, dates and has-flags', async () => {
    await searchOn();
    const q = await quad();
    const th1 = await startThread(q.aApi, q.b, 'filter alpha target');
    await startThread(q.aApi, q.b, 'filter beta target');
    const inThread = await q.aApi.call('get', `/messages/search?q=target&thread_id=${th1.id}`);
    expect((inThread.body as SearchPage).hits.every((h) => h.thread_id === th1.id)).toBe(true);
    const fromB = await q.aApi.call('get', `/messages/search?q=target&from_user_id=${q.b.id}`);
    expect((fromB.body as SearchPage).hits).toHaveLength(0);
    const fromA = await q.aApi.call('get', `/messages/search?q=target&from_user_id=${q.a.id}`);
    expect((fromA.body as SearchPage).hits.length).toBeGreaterThan(0);
    const future = await q.aApi.call('get', '/messages/search?q=target&date_from=2999-01-01');
    expect((future.body as SearchPage).hits).toHaveLength(0);
    const noAtt = await q.aApi.call('get', '/messages/search?q=target&has=attachment');
    expect((noAtt.body as SearchPage).hits).toHaveLength(0);
    const badKey = await q.aApi.call('get', '/messages/search?q=target&nope=1');
    expect(badKey.status).toBe(422);
  });

  it('pages with a keyset cursor and honors max_results', async () => {
    await searchOn();
    expect(((await (await loggedIn(app, (await makeUser(db, { assigned: true })))).call('get', '/messages/search/features')).body).max_results).toBe(25);
    await searchOn({ max_results: 20 });
    const q = await quad();
    for (const word of ['pageable one', 'pageable two', 'pageable three']) await startThread(q.aApi, q.b, word);
    const p1 = await q.aApi.call('get', '/messages/search?q=pageable&limit=2');
    const page1 = p1.body as SearchPage;
    expect(page1.hits).toHaveLength(2);
    expect(page1.next_cursor).toBeTruthy();
    const p2 = await q.aApi.call('get', `/messages/search?q=pageable&cursor=${encodeURIComponent(page1.next_cursor!)}`);
    const page2 = p2.body as SearchPage;
    expect(page2.hits.length).toBeGreaterThan(0);
    expect(page2.hits.map((h) => h.message_id).some((id) => page1.hits.map((x) => x.message_id).includes(id))).toBe(false);
    await searchOn();
  });

  it('honors min_query_length', async () => {
    await searchOn({ min_query_length: 4 });
    const q = await quad();
    await startThread(q.aApi, q.b, 'min length probe');
    const short = await q.aApi.call('get', '/messages/search?q=pro');
    expect(short.status).toBe(422);
    const ok = await q.aApi.call('get', '/messages/search?q=prob');
    expect(ok.status).toBe(200);
    await searchOn();
  });
});

describe('the fuzzy pass', () => {
  it('a typo still finds the message, marked fuzzy on the page and the hit', async () => {
    await searchOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b, 'hello search world');
    const hit = await q.aApi.call('get', '/messages/search?q=serch');
    const page = hit.body as SearchPage;
    expect(page.hits.map((h) => h.message_id)).toContain(th.original.id);
    expect(page.fuzzy).toBe(true);
    expect(page.hits.find((h) => h.message_id === th.original.id)!.fuzzy).toBe(true);
  });

  it('stays off when the fuzzy option is disabled', async () => {
    await searchOn({ fuzzy: false });
    const q = await quad();
    await startThread(q.aApi, q.b, 'hello search world');
    const hit = await q.aApi.call('get', '/messages/search?q=serch');
    const page = hit.body as SearchPage;
    expect(page.hits).toHaveLength(0);
    expect(page.fuzzy).toBe(false);
    await searchOn();
  });
});

describe('participation and lifecycle', () => {
  it('tombstoned messages never match', async () => {
    await searchOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b, 'tombstone target');
    expect((await q.aApi.call('delete', `/messages/${th.original.id}`)).status).toBe(204);
    const hit = await q.aApi.call('get', '/messages/search?q=tombstone');
    expect((hit.body as SearchPage).hits.map((h) => h.message_id)).not.toContain(th.original.id);
  });

  it('leaving a channel ends its history for me; archived channels only match when the option says so', async () => {
    await searchOn();
    await channelsOn();
    const q = await quad();
    const ch = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, q.c.id], subject: 'Searchable channel', body: 'channel secret anchor' });
    expect(ch.status).toBe(201);
    const chBody = ch.body as Thread;
    const before = await q.bApi.call('get', '/messages/search?q=anchor');
    expect((before.body as SearchPage).hits.map((h) => h.message_id)).toContain(chBody.original.id);
    await q.bApi.call('post', `/messages/threads/${chBody.id}/leave`, {});
    const after = await q.bApi.call('get', '/messages/search?q=anchor');
    expect((after.body as SearchPage).hits.map((h) => h.message_id)).not.toContain(chBody.original.id);
    // archive: with the option off the message disappears; with it on it stays for remaining members
    expect((await q.aApi.call('post', `/messages/threads/${chBody.id}/archive`, { archived: true })).status).toBe(200);
    const archived = await q.aApi.call('get', '/messages/search?q=anchor');
    expect((archived.body as SearchPage).hits.map((h) => h.message_id)).not.toContain(chBody.original.id);
    await searchOn({ search_archived_channels: true });
    const archivedOn = await q.aApi.call('get', '/messages/search?q=anchor');
    expect((archivedOn.body as SearchPage).hits.map((h) => h.message_id)).toContain(chBody.original.id);
    await searchOn();
  });
});

describe('the guarded settings door', () => {
  it('needs a step-up and If-Match, refuses unknown keys, audits the change', async () => {
    await searchOn();
    const q = await quad();
    expect((await q.aApi.call('get', '/settings/connect-search')).status).toBe(200);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    const noStep = await admin.call('get', '/settings/connect-search');
    expect(noStep.status).toBe(200);
    const cur = await admin.call('get', '/settings/connect-search');
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const putNoStep = await admin.call('put', '/settings/connect-search', { reason: 'No step up yet', value: { fuzzy: false } }, { 'If-Match': tag });
    expect(putNoStep.status).toBe(401);
    await admin.stepUp(adminUser.password);
    const bad = await admin.call('put', '/settings/connect-search', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/connect-search', { reason: 'No tag', value: { fuzzy: false } });
    expect(noTag.status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-search', { reason: 'Quieter search', value: { fuzzy: false } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.fuzzy).toBe(false);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_search_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    await admin.call('put', '/settings/connect-search', { reason: 'Back to defaults', value: SEARCH_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});
