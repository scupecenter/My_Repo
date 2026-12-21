import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

// Channel threads (migration 8071, contract 0.15.9866; design docs/spec/connect-channel-threads.md): a side thread on a channel
// flow message behind the connect.features.channel_threads switch - OFF by default, the three auto-follow switches ship on.
// A channel thread is a message_threads row with parent_channel_id + root_message_id: participation, RLS and archive state
// inherit from the parent channel; the follow is private per person; the flow message carries the thread mark; the Threads
// view lists the roots with the all/started/following filters. Stacked on the pins chain (2100/2110/4256/8056/8067/8068/8069).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CCTH as string });
  db = await superDbFor('CCTH');
});
afterAll(async () => {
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
const CTH_ON = { enabled: true, follow_on_reply: true, follow_on_start: true, follow_on_mention: true, show_reply_marks_in_flow: true, max_thread_panel_messages: 200 };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const cthOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.channel_threads'`, [JSON.stringify({ ...CTH_ON, ...over })]);
const cthOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.channel_threads'`);
const channelsOn = () => db.query(`UPDATE settings SET value = '{"enabled": true, "max_members": 50, "member_add": "creator_admin", "allow_rename": true, "allow_archive": true}'::jsonb, updated_at = now() WHERE key = 'channels.features'`);

interface Msg { id: string; body: string; deleted?: boolean; thread_mark?: { thread_id: string; reply_count: number; last_reply_at: string; repliers: { id: string }[] } | null }
interface Thread {
  id: string; kind?: string; archived?: boolean; following?: boolean; parent_channel_id?: string | null; root_message_id?: string | null;
  original: Msg; replies: Msg[];
}
interface Root { thread_id: string; root_message_id: string; subject: string; reply_count: number; last_reply_at: string; started_by: { id: string }; following: boolean }

const makeChannel = async (api: Api, members: TestUser[]) => {
  const r = await api.call('post', '/messages/channels', { member_ids: members.map((u) => u.id), subject: 'Threads channel', body: 'first post in the channel' });
  expect(r.status).toBe(201);
  return r.body as Thread;
};
const readThread = async (api: Api, id: string) => (await api.call('get', `/messages/threads/${id}`)).body as Thread;

beforeAll(msgOn);

describe('channel threads (8071)', () => {
  it('is off by default: every door refuses 403 and the features read shows enabled false', async () => {
    await cthOff();
    await channelsOn();
    const q = await quad();
    expect((await q.aApi.call('get', '/messages/channel-threads/features')).body.enabled).toBe(false);
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    expect((await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).status).toBe(403);
    expect((await q.bApi.call('get', `/messages/channels/${ch.id}/threads`)).status).toBe(403);
    expect((await q.bApi.call('post', `/messages/threads/${ch.id}/follow`, { on: true })).status).toBe(403);
    const read = await readThread(q.aApi, ch.id);
    expect(read.original.thread_mark ?? null).toBeNull();
    await cthOn();
  });

  it('starts a thread on a flow message: parent and root on the read, follow_on_start follows, re-start is idempotent', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const r = await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, { body: 'first threaded answer' });
    expect(r.status).toBe(200);
    const th = r.body as Thread;
    expect(th.parent_channel_id).toBe(ch.id);
    expect(th.root_message_id).toBe(ch.original.id);
    expect(th.following).toBe(true); // follow_on_start
    expect(th.original.body).toBe('first post in the channel'); // the root sits on top of the panel
    expect(th.replies.some((m) => m.body === 'first threaded answer')).toBe(true);
    const again = await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {});
    expect(again.status).toBe(200);
    expect((again.body as Thread).id).toBe(th.id);
    // a direct-thread message and a non-member are refused
    const direct = await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Direct', body: 'hello' });
    expect((await q.aApi.call('post', `/messages/actions/${(direct.body as Thread).original.id}/thread`, {})).status).toBe(422);
    expect((await q.dApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).status).toBe(404); // RLS hides the message: a non-member cannot tell it exists
  });

  it('a reply follows the replier (follow_on_reply), a mention follows the mentioned (follow_on_mention), the flow mark counts', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const th = (await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).body as Thread;
    expect((await q.cApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'an answer from c' })).status).toBe(201);
    expect((await readThread(q.cApi, th.id)).following).toBe(true); // follow_on_reply
    // a mention of a in the thread follows a without a reply of their own
    const men = await q.cApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'looping in @admin', mention_user_ids: [q.a.id] });
    expect(men.status).toBe(201);
    expect((await readThread(q.aApi, th.id)).following).toBe(true); // follow_on_mention
    // the mark on the flow message: two replies, the latest repliers newest first
    const flow = await readThread(q.aApi, ch.id);
    const mark = flow.original.thread_mark;
    expect(mark).toBeTruthy();
    expect(mark!.thread_id).toBe(th.id);
    expect(mark!.reply_count).toBe(2);
    expect(mark!.repliers[0]!.id).toBe(q.c.id);
  });

  it('the follow door: unfollow and follow by hand; a direct thread 422s, a non-member 404s', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const th = (await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).body as Thread;
    const off = await q.bApi.call('post', `/messages/threads/${th.id}/follow`, { on: false });
    expect(off.status).toBe(200);
    expect((off.body as Thread).following).toBe(false);
    const on = await q.bApi.call('post', `/messages/threads/${th.id}/follow`, { on: true });
    expect((on.body as Thread).following).toBe(true);
    const direct = await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Direct', body: 'hello' });
    expect((await q.aApi.call('post', `/messages/threads/${(direct.body as Thread).id}/follow`, { on: true })).status).toBe(422);
    expect((await q.dApi.call('post', `/messages/threads/${th.id}/follow`, { on: true })).status).toBe(404);
  });

  it('the Threads view: newest activity first, the three filters, bad filter and cursor 422, a non-member 403s', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const th1 = (await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).body as Thread;
    const r2 = await q.aApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'second flow message' });
    const flow2 = (r2.body as Thread).replies[0]!;
    const th2 = (await q.aApi.call('post', `/messages/actions/${flow2.id}/thread`, {})).body as Thread;
    const all = (await q.aApi.call('get', `/messages/channels/${ch.id}/threads`)).body as { items: Root[]; next_cursor: string | null };
    expect(all.items.map((x) => x.thread_id)).toEqual([th2.id, th1.id]); // newest activity first
    expect(all.items[0]).toMatchObject({ root_message_id: flow2.id, reply_count: 0, following: true });
    expect(all.next_cursor).toBeNull();
    const started = (await q.aApi.call('get', `/messages/channels/${ch.id}/threads?filter=started`)).body as { items: Root[] };
    expect(started.items.map((x) => x.thread_id)).toEqual([th2.id]);
    await q.aApi.call('post', `/messages/threads/${th2.id}/follow`, { on: false });
    const following = (await q.aApi.call('get', `/messages/channels/${ch.id}/threads?filter=following`)).body as { items: Root[] };
    expect(following.items).toEqual([]);
    expect((await q.aApi.call('get', `/messages/channels/${ch.id}/threads?filter=nope`)).status).toBe(422);
    expect((await q.aApi.call('get', `/messages/channels/${ch.id}/threads?cursor=garbage`)).status).toBe(422);
    expect((await q.dApi.call('get', `/messages/channels/${ch.id}/threads`)).status).toBe(403);
  });

  it('archiving the channel cascades: writes refuse, reads and unfollow stay allowed, unarchive restores', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const th = (await q.bApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).body as Thread;
    expect((await q.aApi.call('post', `/messages/threads/${ch.id}/archive`, { archived: true })).status).toBe(200);
    expect((await q.cApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'no' })).status).toBe(422);
    expect((await q.cApi.call('post', `/messages/actions/${ch.original.id}/thread`, {})).status).toBe(422);
    expect((await q.cApi.call('get', `/messages/threads/${th.id}`)).status).toBe(200); // reads stay allowed
    expect((await q.cApi.call('get', `/messages/channels/${ch.id}/threads`)).status).toBe(200);
    expect((await q.bApi.call('post', `/messages/threads/${th.id}/follow`, { on: false })).status).toBe(200); // unfollow stays allowed
    expect((await q.aApi.call('post', `/messages/threads/${ch.id}/archive`, { archived: false })).status).toBe(200);
    expect((await q.cApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'back on' })).status).toBe(201);
  });

  it('a tombstoned root refuses a fresh start and its mark drops out of the flow', async () => {
    await cthOn();
    await channelsOn();
    const q = await quad();
    const ch = await makeChannel(q.aApi, [q.b, q.c]);
    const r2 = await q.aApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'a flow message to delete' });
    const flow2 = (r2.body as Thread).replies[0]!;
    const th = (await q.bApi.call('post', `/messages/actions/${flow2.id}/thread`, {})).body as Thread;
    expect((await q.aApi.call('delete', `/messages/${flow2.id}`)).status).toBe(204);
    expect((await q.bApi.call('post', `/messages/actions/${flow2.id}/thread`, {})).status).toBe(422);
    const flow = await readThread(q.aApi, ch.id);
    const tomb = flow.replies.find((m) => m.id === flow2.id);
    expect(tomb!.thread_mark ?? null).toBeNull();
    expect((await q.bApi.call('get', `/messages/threads/${th.id}`)).status).toBe(200); // the existing thread still reads
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update that merges', async () => {
    await cthOn();
    const q = await quad();
    const plain = await q.aApi.call('get', '/settings/connect-channel-threads');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-channel-threads');
    expect(cur.status).toBe(200);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const bad = await admin.call('put', '/settings/connect-channel-threads', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/connect-channel-threads', { reason: 'No tag', value: { follow_on_mention: false } });
    expect(noTag.status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-channel-threads', { reason: 'Quieter follows', value: { follow_on_mention: false } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.follow_on_mention).toBe(false);
    expect(ok.body.enabled).toBe(true); // merged, not replaced
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_channel_threads_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-channel-threads', { reason: 'Stale tag', value: { follow_on_mention: true } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-channel-threads', { reason: 'Back to defaults', value: CTH_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});
