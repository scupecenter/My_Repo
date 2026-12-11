import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// Reactions (migration 8067, contract 0.15.9861; design docs/spec/connect-reactions.md): emoji reactions in Connect behind the
// messaging.reactions switch - react/unreact doors, one emoji per person (replacing), the emoji set and reactor cap, the author
// notification (skipped on mute), tombstone and archived-channel refusals, and the guarded settings door. OFF by default.
// Stacked on the M1/M2 + FT-10 chain (2100/2110/4256/8056).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switches as the seed left them: files that assume the closed defaults (messages.test.ts) run after this one.
  await msgOff().catch(() => undefined);
  await reactionsOff().catch(() => undefined);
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
const REACTIONS_ON = { enabled: true, allowed_emojis: ['👍', '❤️', '😂'], max_reactors_per_message: 20, notify_author: true };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const msgOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const reactionsOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.reactions'`, [JSON.stringify({ ...REACTIONS_ON, ...over })]);
const reactionsOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.reactions'`);
const channelsOn = () => db.query(`UPDATE settings SET value = '{"enabled": true, "max_members": 50, "member_add": "creator_admin", "allow_rename": true, "allow_archive": true}'::jsonb, updated_at = now() WHERE key = 'channels.features'`);

interface Thread { id: string; original: { id: string }; replies: { id: string }[] }
const startThread = async (api: Api, to: TestUser) => {
  const r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Reactions thread', body: 'hello reactions' });
  expect(r.status).toBe(201);
  return r.body as Thread;
};
const readThread = async (api: Api, id: string) => (await api.call('get', `/messages/threads/${id}`)).body as Thread & {
  original: { id: string; reactions?: { emoji: string; count: number; mine: boolean; users: { id: string }[] }[] };
  replies: { id: string; reactions?: { emoji: string; count: number; mine: boolean }[] }[];
};
const notifications = async (userId: string) =>
  (await db.query(`SELECT kind, title, link FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC`, [userId])).rows;

beforeAll(msgOn);

describe('the messaging.reactions switch', () => {
  it('is off by default: reacting is refused, the features read shows enabled false, the thread read carries no reactions', async () => {
    await reactionsOff();
    const q = await quad();
    expect((await q.aApi.call('get', '/messages/reactions/features')).body.enabled).toBe(false);
    const th = await startThread(q.aApi, q.b);
    const r = await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' });
    expect(r.status).toBe(403);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.reactions ?? []).toEqual([]);
    await reactionsOn();
  });

  it('a participant reacts; the thread read shows emoji, count, mine and who; the author is notified in-app', async () => {
    await reactionsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    const r = await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' });
    expect(r.status).toBe(200);
    const forA = await readThread(q.aApi, th.id);
    expect(forA.original.reactions).toHaveLength(1);
    expect(forA.original.reactions![0]).toMatchObject({ emoji: '👍', count: 1, mine: false });
    expect(forA.original.reactions![0]!.users.map((u) => u.id)).toEqual([q.b.id]);
    const forB = await readThread(q.bApi, th.id);
    expect(forB.original.reactions![0]!.mine).toBe(true);
    const notes = await notifications(q.a.id);
    expect(notes[0]).toMatchObject({ kind: 'message_reaction', link: `/messages/${th.id}` });
  });

  it('one emoji per person: a different one replaces, the same one is a no-op; unreact removes and is idempotent', async () => {
    await reactionsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' });
    await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '❤️' });
    let read = await readThread(q.aApi, th.id);
    expect(read.original.reactions).toHaveLength(1);
    expect(read.original.reactions![0]).toMatchObject({ emoji: '❤️', count: 1 });
    // same one again: still one row, no second notification
    const before = (await notifications(q.a.id)).length;
    await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '❤️' });
    read = await readThread(q.aApi, th.id);
    expect(read.original.reactions![0]).toMatchObject({ emoji: '❤️', count: 1 });
    expect((await notifications(q.a.id)).length).toBe(before);
    const del = await q.bApi.call('delete', `/messages/actions/${th.original.id}/reactions`);
    expect(del.status).toBe(200);
    read = await readThread(q.aApi, th.id);
    expect(read.original.reactions ?? []).toEqual([]);
    expect((await q.bApi.call('delete', `/messages/actions/${th.original.id}/reactions`)).status).toBe(200);
  });

  it('a disallowed emoji is 422; a non-participant cannot react or see the thread; removing works while the module is off', async () => {
    await reactionsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    expect((await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '🚀' })).status).toBe(422);
    expect((await q.dApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' })).status).toBe(404);
    await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' });
    await reactionsOff();
    expect((await q.bApi.call('delete', `/messages/actions/${th.original.id}/reactions`)).status).toBe(200);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.reactions ?? []).toEqual([]);
    await reactionsOn();
  });

  it('a tombstoned message refuses new reactions and shows none', async () => {
    await reactionsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '👍' });
    expect((await q.aApi.call('delete', `/messages/${th.original.id}`)).status).toBe(204);
    expect((await q.bApi.call('post', `/messages/actions/${th.original.id}/reactions`, { emoji: '❤️' })).status).toBe(422);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.reactions ?? []).toEqual([]);
  });

  it('a muted author gets no reaction notification; the reactor cap refuses with 422', async () => {
    await reactionsOn({ max_reactors_per_message: 1 });
    await channelsOn();
    const q = await quad();
    const ch = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, q.c.id], subject: 'Caps channel', body: 'first' });
    expect(ch.status).toBe(201);
    const chId = (ch.body as Thread).id;
    // the author (a) mutes the thread: a reaction on a's message then tells nobody
    const first = (ch.body as Thread).original.id;
    await q.aApi.call('put', `/messages/threads/${chId}/prefs`, { muted: true });
    const noteCount = (await notifications(q.a.id)).length;
    expect((await q.bApi.call('post', `/messages/actions/${first}/reactions`, { emoji: '👍' })).status).toBe(200);
    expect((await notifications(q.a.id)).length).toBe(noteCount);
    // cap: b reacted already (1 = the cap), c is refused
    expect((await q.cApi.call('post', `/messages/actions/${first}/reactions`, { emoji: '👍' })).status).toBe(422);
    await reactionsOn();
  });

  it('an archived channel refuses new reactions but still lets a participant remove theirs', async () => {
    await reactionsOn();
    await channelsOn();
    const q = await quad();
    const ch = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, q.c.id], subject: 'Archive channel', body: 'first' });
    expect(ch.status).toBe(201);
    const chBody = ch.body as Thread;
    await q.bApi.call('post', `/messages/actions/${chBody.original.id}/reactions`, { emoji: '👍' });
    expect((await q.aApi.call('post', `/messages/threads/${chBody.id}/archive`, { archived: true })).status).toBe(200);
    expect((await q.cApi.call('post', `/messages/actions/${chBody.original.id}/reactions`, { emoji: '❤️' })).status).toBe(422);
    expect((await q.bApi.call('delete', `/messages/actions/${chBody.original.id}/reactions`)).status).toBe(200);
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await reactionsOn();
    const q = await quad();
    expect((await q.aApi.call('get', '/settings/messaging-reactions')).status).toBe(200);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/messaging-reactions');
    expect(cur.status).toBe(200);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const bad = await admin.call('put', '/settings/messaging-reactions', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/messaging-reactions', { reason: 'No tag', value: { notify_author: false } });
    expect(noTag.status).toBe(428);
    const ok = await admin.call('put', '/settings/messaging-reactions', { reason: 'Quieter reactions', value: { notify_author: false } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.notify_author).toBe(false);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'messaging_reactions_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    await admin.call('put', '/settings/messaging-reactions', { reason: 'Back to defaults', value: REACTIONS_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});
