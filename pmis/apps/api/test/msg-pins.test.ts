import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// Pins (migration 8069, contract 0.15.9864; design docs/spec/connect-pins.md): message pins (the thread's Pinned panel) and
// private thread pins behind the connect.features.pins switch - the channel-pinners rule, the caps that refuse (never
// silently drop), content-free system lines, tombstone and archived refusals, and the guarded settings door. OFF by default.
// Stacked on the M1/M2 + FT-10 + reactions + search chain (2100/2110/4256/8056/8067/8068).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switches as the seed left them: files that assume the closed defaults (messages.test.ts) run after this one.
  await msgOff().catch(() => undefined);
  await pinsOff().catch(() => undefined);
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
const PINS_ON = { enabled: true, max_pinned_messages_per_thread: 20, max_pinned_threads_per_user: 10, channel_pinners: 'admins', show_pin_event_in_thread: true };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const msgOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const pinsOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.pins'`, [JSON.stringify({ ...PINS_ON, ...over })]);
const pinsOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.pins'`);
const channelsOn = () => db.query(`UPDATE settings SET value = '{"enabled": true, "max_members": 50, "member_add": "creator_admin", "allow_rename": true, "allow_archive": true}'::jsonb, updated_at = now() WHERE key = 'channels.features'`);

interface Msg { id: string; pinned?: boolean; system_kind?: 'pin' | 'unpin' | null; system_message_id?: string | null; body: string; deleted?: boolean }
interface Thread { id: string; original: Msg; replies: Msg[]; pinned_ids?: string[] }
const startThread = async (api: Api, to: TestUser) => {
  const r = await api.call('post', '/messages/threads', { to_user_id: to.id, subject: 'Pins thread', body: 'hello pins' });
  expect(r.status).toBe(201);
  return r.body as Thread;
};
const readThread = async (api: Api, id: string) => (await api.call('get', `/messages/threads/${id}`)).body as Thread;

beforeAll(msgOn);

describe('the connect.features.pins switch', () => {
  it('is off by default: pinning is refused, the features read shows enabled false, the read carries no pins', async () => {
    await pinsOff();
    const q = await quad();
    expect((await q.aApi.call('get', '/messages/pins/features')).body.enabled).toBe(false);
    const th = await startThread(q.aApi, q.b);
    expect((await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true })).status).toBe(403);
    expect((await q.bApi.call('post', `/messages/threads/${th.id}/pin`, { on: true })).status).toBe(403);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.pinned).toBe(false);
    expect(read.pinned_ids).toEqual([]);
    await pinsOn();
  });

  it('a participant pins: the panel, the badge, the content-free system line; unpin removes the pin and writes its line', async () => {
    await pinsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    const r = await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true });
    expect(r.status).toBe(200);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.pinned).toBe(true);
    expect(read.pinned_ids).toEqual([th.original.id]);
    const line = read.replies.find((m) => m.system_kind === 'pin');
    expect(line).toBeTruthy();
    expect(line!.body).toBe('');
    expect(line!.system_message_id).toBe(th.original.id);
    const un = await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: false });
    expect(un.status).toBe(200);
    const read2 = await readThread(q.aApi, th.id);
    expect(read2.original.pinned).toBe(false);
    expect(read2.pinned_ids).toEqual([]);
    expect(read2.replies.some((m) => m.system_kind === 'unpin' && m.system_message_id === th.original.id)).toBe(true);
  });

  it('repin is idempotent and moves the pin to the top; with the event option off no system line is written', async () => {
    await pinsOn({ show_pin_event_in_thread: false });
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    const r1 = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'second message' });
    expect(r1.status).toBe(201);
    const second = (r1.body as Thread).replies[0]!;
    await q.bApi.call('post', `/messages/actions/${second.id}/pin`, { on: true });
    await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true });
    let read = await readThread(q.aApi, th.id);
    expect(read.pinned_ids).toEqual([th.original.id, second.id]);
    expect(read.replies.filter((m) => m.system_kind)).toHaveLength(0);
    // repin the second: still one pin row, now the newest
    const rows = async () => (await db.query(`SELECT count(*)::int AS n FROM message_pins WHERE message_id = $1`, [second.id])).rows[0]!.n;
    expect(await rows()).toBe(1);
    await q.bApi.call('post', `/messages/actions/${second.id}/pin`, { on: true });
    expect(await rows()).toBe(1);
    read = await readThread(q.aApi, th.id);
    expect(read.pinned_ids).toEqual([second.id, th.original.id]);
    await pinsOn();
  });

  it('a non-participant gets 404; a tombstoned message refuses a pin and drops out of the panel', async () => {
    await pinsOn();
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    expect((await q.dApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true })).status).toBe(404);
    await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true });
    expect((await q.aApi.call('delete', `/messages/${th.original.id}`)).status).toBe(204);
    expect((await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true })).status).toBe(422);
    const read = await readThread(q.aApi, th.id);
    expect(read.original.pinned).toBe(false);
    expect(read.pinned_ids).toEqual([]);
  });

  it('the message cap refuses with 422 and never silently drops', async () => {
    await pinsOn({ max_pinned_messages_per_thread: 1 });
    const q = await quad();
    const th = await startThread(q.aApi, q.b);
    const r1 = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'second message' });
    const second = (r1.body as Thread).replies[0]!;
    expect((await q.bApi.call('post', `/messages/actions/${th.original.id}/pin`, { on: true })).status).toBe(200);
    expect((await q.bApi.call('post', `/messages/actions/${second.id}/pin`, { on: true })).status).toBe(422);
    const read = await readThread(q.aApi, th.id);
    expect(read.pinned_ids).toEqual([th.original.id]);
    await pinsOn();
  });

  it('channel pins are for channel admins by default; everyone mode lets a member pin; an archived channel refuses', async () => {
    await pinsOn();
    await channelsOn();
    const q = await quad();
    const ch = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, q.c.id], subject: 'Pins channel', body: 'first' });
    expect(ch.status).toBe(201);
    const chBody = ch.body as Thread;
    // member b is not a channel admin: refused while channel_pinners = admins
    expect((await q.bApi.call('post', `/messages/actions/${chBody.original.id}/pin`, { on: true })).status).toBe(403);
    // the creator admin pins
    expect((await q.aApi.call('post', `/messages/actions/${chBody.original.id}/pin`, { on: true })).status).toBe(200);
    // everyone mode: the member can pin too
    await pinsOn({ channel_pinners: 'everyone' });
    const r1 = await q.aApi.call('post', `/messages/threads/${chBody.id}/replies`, { body: 'second' });
    const second = (r1.body as Thread).replies[0]!;
    expect((await q.cApi.call('post', `/messages/actions/${second.id}/pin`, { on: true })).status).toBe(200);
    // archived: refused
    expect((await q.aApi.call('post', `/messages/threads/${chBody.id}/archive`, { archived: true })).status).toBe(200);
    expect((await q.aApi.call('post', `/messages/actions/${chBody.original.id}/pin`, { on: false })).status).toBe(200); // unpin still works
    expect((await q.cApi.call('post', `/messages/actions/${second.id}/pin`, { on: false })).status).toBe(200);
    expect((await q.cApi.call('post', `/messages/actions/${second.id}/pin`, { on: true })).status).toBe(422);
    await pinsOn();
  });

  it('thread pins are private, capped and idempotent; the list puts the pinned group first', async () => {
    await pinsOn({ max_pinned_threads_per_user: 1 });
    const q = await quad();
    const th1 = await startThread(q.aApi, q.b);
    const th2 = await startThread(q.aApi, q.c);
    expect((await q.aApi.call('post', `/messages/threads/${th1.id}/pin`, { on: true })).status).toBe(204);
    expect((await q.aApi.call('post', `/messages/threads/${th1.id}/pin`, { on: true })).status).toBe(204); // idempotent
    expect((await q.aApi.call('post', `/messages/threads/${th2.id}/pin`, { on: true })).status).toBe(422); // the cap refuses
    // a newer message in th2 does not outrank the pinned th1
    await q.cApi.call('post', `/messages/threads/${th2.id}/replies`, { body: 'newest activity' });
    const list = (await q.aApi.call('get', '/messages/threads')).body as { items: { id: string; pinned?: boolean }[] };
    const mine = list.items.filter((t) => t.id === th1.id || t.id === th2.id);
    expect(mine[0]!.id).toBe(th1.id);
    expect(mine[0]!.pinned).toBe(true);
    expect(mine[1]!.pinned).toBe(false);
    // private: b's list does not mark th1 pinned
    const forB = (await q.bApi.call('get', '/messages/threads')).body as { items: { id: string; pinned?: boolean }[] };
    expect(forB.items.find((t) => t.id === th1.id)!.pinned).toBe(false);
    expect((await q.aApi.call('post', `/messages/threads/${th1.id}/pin`, { on: false })).status).toBe(204);
    expect((await q.aApi.call('post', `/messages/threads/${th2.id}/pin`, { on: true })).status).toBe(204);
    await pinsOn();
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await pinsOn();
    const q = await quad();
    const plain = await q.aApi.call('get', '/settings/connect-pins');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-pins');
    expect(cur.status).toBe(200);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    const bad = await admin.call('put', '/settings/connect-pins', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag });
    expect(bad.status).toBe(422);
    const noTag = await admin.call('put', '/settings/connect-pins', { reason: 'No tag', value: { show_pin_event_in_thread: false } });
    expect(noTag.status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-pins', { reason: 'Quieter pins', value: { show_pin_event_in_thread: false } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.show_pin_event_in_thread).toBe(false);
    expect(ok.body.enabled).toBe(true);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_pins_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-pins', { reason: 'Stale tag', value: { show_pin_event_in_thread: true } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-pins', { reason: 'Back to defaults', value: PINS_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});
