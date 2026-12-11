import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// Presence (migration 8072, contract 0.15.9875; design docs/spec/connect-presence.md): the guarded master door
// connect.features.presence (OFF by default: nothing collected, nothing carried), the heartbeat (touch; a held Busy/DND
// survives it), derived Available/Away, held states with a note and a clear-after, the personal visibility override
// (nobody reads as absence, my own row always reads to me), show_last_seen, and the settings door. Stacked on the
// M1/M2 + FT-10 + reactions + search + pins + channel-threads chain (2100/2110/4256/8056/8067/8068/8069/8071).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switch as the seed left it: files that assume the closed default (messages.test.ts) run after this one.
  await msgOff().catch(() => undefined);
  await app.close();
  await db.end();
});

interface Pair { a: TestUser; b: TestUser; aApi: Api; bApi: Api }
async function pair(): Promise<Pair> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  return { a, b, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b) };
}

const FEATURES_ON = { enabled: true, allow_edit: true, allow_delete: true, allow_forward: true, show_read_state: true };
const PRES_ON = { enabled: true, away_after_minutes: 10, offline_grace_seconds: 60, default_visibility: 'organization', show_last_seen: false };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const msgOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const presOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.presence'`, [JSON.stringify({ ...PRES_ON, ...over })]);
const presOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.presence'`);

const presenceOf = async (api: Api, ids: string[]) => api.call('get', `/meetings/presence?users=${ids.join(',')}`);
const touch = (api: Api) => api.call('post', '/me/presence/touch');
const profileTag = async (api: Api): Promise<string> => String((await api.call('get', '/me/profile')).headers.etag);
const patchPrefs = async (api: Api, ui_prefs: unknown) => api.call('patch', '/me/profile', { ui_prefs }, { 'If-Match': await profileTag(api) });

beforeAll(msgOn);

describe('the connect.features.presence switch', () => {
  it('is off by default: set is refused, the heartbeat writes no row, no read or payload carries presence', async () => {
    await presOff();
    const q = await pair();
    expect((await q.aApi.call('get', '/messages/presence/features')).body.enabled).toBe(false);
    expect((await q.bApi.call('put', '/me/presence', { status: 'busy' })).status).toBe(403);
    expect((await touch(q.bApi)).status).toBe(204);
    const read = await presenceOf(q.aApi, [q.b.id]);
    expect(read.status).toBe(200);
    expect(read.body).toEqual({});
    const row = await db.query(`SELECT count(*)::int AS n FROM user_presence WHERE user_id = $1`, [q.b.id]);
    expect(row.rows[0].n).toBe(0);
    const th = (await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Presence', body: 'hi' })).body as { id: string };
    const list = (await q.aApi.call('get', '/messages/threads')).body as { items: { id: string; other: { presence?: unknown } }[] };
    expect(list.items.find((t) => t.id === th.id)?.other.presence).toBeUndefined();
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await presOn();
    const q = await pair();
    const plain = await q.aApi.call('get', '/settings/connect-presence');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    const su = await q.aApi.stepUp(q.a.password); // without a step-up the door never hears the request (428)
    expect(su.status).toBe(200);
    expect((await q.aApi.call('put', '/settings/connect-presence', { reason: 'Not allowed', value: { enabled: false } }, { 'If-Match': plain.headers['etag'] as string })).status).toBe(403);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-presence');
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const bad = await admin.call('put', '/settings/connect-presence', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/connect-presence', { reason: 'No tag', value: { show_last_seen: true } });
    expect(noTag.status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-presence', { reason: 'Show last seen', value: { show_last_seen: true } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.show_last_seen).toBe(true);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_presence_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-presence', { reason: 'Stale tag', value: { show_last_seen: false } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-presence', { reason: 'Back to defaults', value: PRES_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});

describe('the heartbeat and the derived states', () => {
  it('touch marks me active; a never-active user reads Away; reads ride the thread payload', async () => {
    await presOn();
    const q = await pair();
    // B never active: reads Away, not Available (honest).
    let read = await presenceOf(q.aApi, [q.b.id]);
    expect(read.body[q.b.id].status).toBe('away');
    await touch(q.bApi);
    read = await presenceOf(q.aApi, [q.b.id]);
    expect(read.body[q.b.id].status).toBe('available');
    expect(read.body[q.b.id].last_active_at).toBeUndefined(); // show_last_seen off
    // The thread list carries the same snapshot.
    const th = (await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Presence', body: 'hi' })).body as { id: string };
    const list = (await q.aApi.call('get', '/messages/threads')).body as { items: { id: string; other: { presence?: { status: string } } }[] };
    expect(list.items.find((t) => t.id === th.id)?.other.presence?.status).toBe('available');
    // The thread read carries it on the participants too.
    const full = (await q.aApi.call('get', `/messages/threads/${th.id}`)).body as { participants: { id: string; presence?: { status: string } }[] };
    expect(full.participants.find((p) => p.id === q.b.id)?.presence?.status).toBe('available');
  });

  it('an old heartbeat derives Away again; the offline grace floors the away window', async () => {
    await presOn({ away_after_minutes: 1, offline_grace_seconds: 120 }); // threshold = max(60s, 120s) = 120s
    const q = await pair();
    await touch(q.bApi);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].status).toBe('available');
    await db.query(`UPDATE user_presence SET last_active_at = now() - interval '90 seconds' WHERE user_id = $1`, [q.b.id]);
    // 90s is past the 1-minute window but inside the 120s grace: one timestamp cannot tell an idle tab from a closed one.
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].status).toBe('available');
    await db.query(`UPDATE user_presence SET last_active_at = now() - interval '150 seconds' WHERE user_id = $1`, [q.b.id]);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].status).toBe('away');
    await touch(q.bApi);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].status).toBe('available');
  });
});

describe('the held states', () => {
  it('busy holds with a note and survives the heartbeat; an expired hold falls back to the derived state', async () => {
    await presOn();
    const q = await pair();
    await touch(q.bApi);
    const until = new Date(Date.now() + 60 * 60_000).toISOString();
    expect((await q.bApi.call('put', '/me/presence', { status: 'busy', message: 'In the field', until })).status).toBe(204);
    await touch(q.bApi); // the heartbeat never clears a held state
    let read = (await presenceOf(q.aApi, [q.b.id])).body[q.b.id];
    expect(read.status).toBe('busy');
    expect(read.message).toBe('In the field');
    await db.query(`UPDATE user_presence SET until = now() - interval '1 minute' WHERE user_id = $1`, [q.b.id]);
    read = (await presenceOf(q.aApi, [q.b.id])).body[q.b.id];
    expect(read.status).toBe('available'); // last_active is fresh again
    expect(read.message).toBeNull();
  });

  it('refusals: a past clear-after is 422, an over-long note is 422, an over-wide read is 422', async () => {
    await presOn();
    const q = await pair();
    expect((await q.bApi.call('put', '/me/presence', { status: 'busy', until: new Date(Date.now() - 60_000).toISOString() })).status).toBe(422);
    expect((await q.bApi.call('put', '/me/presence', { status: 'busy', message: 'x'.repeat(141) })).status).toBe(422);
    const many = Array.from({ length: 201 }, () => q.b.id);
    expect((await presenceOf(q.aApi, many)).status).toBe(422);
  });

  it('dnd holds; setting available clears the hold and the note', async () => {
    await presOn();
    const q = await pair();
    await touch(q.bApi);
    expect((await q.bApi.call('put', '/me/presence', { status: 'dnd', message: 'Do not disturb' })).status).toBe(204);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].status).toBe('dnd');
    expect((await q.bApi.call('put', '/me/presence', { status: 'available' })).status).toBe(204);
    const read = (await presenceOf(q.aApi, [q.b.id])).body[q.b.id];
    expect(read.status).toBe('available');
    expect(read.message).toBeNull();
  });
});

describe('visibility', () => {
  it('nobody reads as absence for others, my own row still reads to me, and clearing the override restores the default', async () => {
    await presOn();
    const q = await pair();
    await touch(q.bApi);
    expect((await patchPrefs(q.bApi, { connect: { presence_visibility: 'nobody' } })).status).toBe(200);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id]).toBeUndefined();
    const mine = await presenceOf(q.bApi, [q.b.id]);
    expect(mine.body[q.b.id]?.status).toBe('available'); // my own row is mine
    // The thread payload hides it too, and a cleared override restores the default.
    const th = (await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Presence', body: 'hi' })).body as { id: string };
    const list = (await q.aApi.call('get', '/messages/threads')).body as { items: { id: string; other: { presence?: unknown } }[] };
    expect(list.items.find((t) => t.id === th.id)?.other.presence).toBeUndefined();
    expect((await patchPrefs(q.bApi, { connect: {} })).status).toBe(200);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id]?.status).toBe('available');
  });

  it('a bad visibility value is 422 and a connect-only body keeps the appearance dimensions', async () => {
    await presOn();
    const q = await pair();
    expect((await patchPrefs(q.bApi, { connect: { presence_visibility: 'friends' } })).status).toBe(422);
    const before = (await q.bApi.call('get', '/me/profile')).body as { ui_prefs: Record<string, unknown> };
    expect((await patchPrefs(q.bApi, { connect: { presence_visibility: 'everyone' } })).status).toBe(200);
    const after = (await q.bApi.call('get', '/me/profile')).body as { ui_prefs: Record<string, unknown> };
    expect((after.ui_prefs.connect as { presence_visibility: string }).presence_visibility).toBe('everyone');
    for (const k of Object.keys(before.ui_prefs)) if (k !== 'connect') expect(after.ui_prefs[k]).toEqual(before.ui_prefs[k]);
  });
});

describe('show_last_seen', () => {
  it('the last-active time rides reads only while the organization shows it', async () => {
    const q = await pair();
    await presOn({ show_last_seen: true });
    await touch(q.bApi);
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].last_active_at).toBeTruthy();
    await presOn({ show_last_seen: false });
    expect((await presenceOf(q.aApi, [q.b.id])).body[q.b.id].last_active_at).toBeUndefined();
    await presOff();
  });
});
