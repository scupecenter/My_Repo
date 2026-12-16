import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

// M2 (migration 2110, contract 0.15.2110): channels in Connect behind the channels.features switch - create, membership,
// rename, archive, per-thread mute, the settings door. OFF by default. Stacked on M1 (2100).

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CCHN as string });
  db = await superDbFor('CCHN');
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

const CHANNELS_ON = { enabled: true, max_members: 50, member_add: 'creator_admin', allow_rename: true, allow_archive: true };
const channelsOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'channels.features'`, [JSON.stringify(CHANNELS_ON)]);
const channelsOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'channels.features'`);

const startChannel = async (api: Api, memberIds: string[], subject = 'Roll-out channel') => {
  const r = await api.call('post', '/messages/channels', { member_ids: memberIds, subject, body: 'First post' });
  expect(r.status).toBe(201);
  return r.body as { id: string; kind: string; participants: { id: string }[] };
};

describe('the channels.features switch (M2)', () => {
  it('is off by default: creating a channel is refused, the features read shows enabled false', async () => {
    await channelsOff();
    const q = await quad();
    expect((await q.aApi.call('get', '/messages/channels/features')).body.enabled).toBe(false);
    const r = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, q.c.id], subject: 'Off', body: 'hi' });
    expect(r.status).toBe(403);
    await channelsOn();
  });

  it('creates a channel with at least two other members; one is not enough; a stranger cannot read it', async () => {
    await channelsOn();
    const q = await quad();
    const few = await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id], subject: 'Too few', body: 'hi' });
    expect(few.status).toBe(422);
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    expect(ch.kind).toBe('channel');
    expect(ch.participants.map((p) => p.id).sort()).toEqual([q.a.id, q.b.id, q.c.id].sort());
    expect((await q.dApi.call('get', `/messages/threads/${ch.id}`)).status).toBe(404);
    const reply = await q.bApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'From a member' });
    expect(reply.status).toBe(201);
    const list = await q.cApi.call('get', '/messages/threads');
    const row = (list.body.items as { id: string; kind: string; member_count: number }[]).find((t) => t.id === ch.id);
    expect(row?.kind).toBe('channel');
    expect(row?.member_count).toBe(3);
  });

  it('membership: the creator adds, a plain member cannot add under creator_admin, removal and leave end access at once', async () => {
    await channelsOn();
    const q = await quad();
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    const denied = await q.bApi.call('post', `/messages/threads/${ch.id}/members`, { user_id: q.d.id });
    expect(denied.status).toBe(403);
    const added = await q.aApi.call('post', `/messages/threads/${ch.id}/members`, { user_id: q.d.id });
    expect(added.status).toBe(201);
    expect((await q.dApi.call('get', `/messages/threads/${ch.id}`)).status).toBe(200);
    const removed = await q.aApi.call('delete', `/messages/threads/${ch.id}/members/${q.d.id}`);
    expect(removed.status).toBe(200);
    expect((await q.dApi.call('get', `/messages/threads/${ch.id}`)).status).toBe(404);
    const noCreator = await q.aApi.call('delete', `/messages/threads/${ch.id}/members/${q.a.id}`);
    expect(noCreator.status).toBe(422);
    const left = await q.cApi.call('post', `/messages/threads/${ch.id}/leave`);
    expect(left.status).toBe(204);
    expect((await q.cApi.call('get', `/messages/threads/${ch.id}`)).status).toBe(404);
    // A re-add restores the history.
    await q.aApi.call('post', `/messages/threads/${ch.id}/members`, { user_id: q.c.id });
    const back = await q.cApi.call('get', `/messages/threads/${ch.id}`);
    expect(back.status).toBe(200);
    expect((back.body as { replies: unknown[] }).replies.length + 1).toBeGreaterThan(0);
  });

  it('rename and archive are creator doors; an archived channel is read only until restored', async () => {
    await channelsOn();
    const q = await quad();
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    const denied = await q.bApi.call('patch', `/messages/threads/${ch.id}`, { subject: 'Not my channel' });
    expect(denied.status).toBe(403);
    const renamed = await q.aApi.call('patch', `/messages/threads/${ch.id}`, { subject: 'Renamed channel' });
    expect(renamed.status).toBe(200);
    expect((renamed.body as { subject: string }).subject).toBe('Renamed channel');
    await q.aApi.call('post', `/messages/threads/${ch.id}/archive`, { archived: true });
    const reply = await q.bApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'While archived' });
    expect(reply.status).toBe(422);
    const read = await q.bApi.call('get', `/messages/threads/${ch.id}`);
    expect(read.status).toBe(200);
    expect((read.body as { archived: boolean }).archived).toBe(true);
    await q.aApi.call('post', `/messages/threads/${ch.id}/archive`, { archived: false });
    expect((await q.bApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'Back open' })).status).toBe(201);
  });

  it('mute is per user and skips the muted member in reply notifications', async () => {
    await channelsOn();
    const q = await quad();
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    // The start message notified b and c; clear the slate for c.
    await db.query(`DELETE FROM notifications WHERE user_id = $1`, [q.c.id]);
    const prefs = await q.cApi.call('put', `/messages/threads/${ch.id}/prefs`, { muted: true });
    expect(prefs.status).toBe(200);
    expect((prefs.body as { muted: boolean }).muted).toBe(true);
    await db.query(`DELETE FROM notifications WHERE user_id = $1`, [q.b.id]);
    await q.aApi.call('post', `/messages/threads/${ch.id}/replies`, { body: 'A reply while c is muted' });
    const cNotes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1`, [q.c.id]);
    const bNotes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'message_received'`, [q.b.id]);
    expect(cNotes.rows[0]!.n).toBe(0);
    expect(bNotes.rows[0]!.n).toBe(1);
    await q.cApi.call('put', `/messages/threads/${ch.id}/prefs`, { muted: false });
  });

  it('settings: admin-only write with reason, If-Match and audit; a member cap is enforced on add', async () => {
    await channelsOn();
    const q = await quad();
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/channels-features');
    expect(cur.status).toBe(200);
    expect(cur.body.can_edit).toBe(true);
    expect(cur.body.enabled).toBe(true);
    const tag = cur.headers['etag'] as string;
    expect(tag).toBeTruthy();
    expect((await admin.call('put', '/settings/channels-features', { reason: 'Cap channels at three members', value: { max_members: 3 } })).status).toBe(428);
    const noReason = await admin.call('put', '/settings/channels-features', { value: { max_members: 3 } }, { 'If-Match': tag });
    expect(noReason.status).toBe(422);
    const small = await admin.call('put', '/settings/channels-features', { reason: 'Cap channels at three members', value: { max_members: 3 } }, { 'If-Match': tag });
    expect(small.status).toBe(200);
    const stale = await admin.call('put', '/settings/channels-features', { reason: 'A stale write is refused', value: { max_members: 4 } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    const audited = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'channels_features_update'`);
    expect(audited.rows[0]!.n).toBeGreaterThan(0);
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    const full = await q.aApi.call('post', `/messages/threads/${ch.id}/members`, { user_id: q.d.id });
    expect(full.status).toBe(422);
    await channelsOn();
  });

  it('member_add any_member lets every member add', async () => {
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'channels.features'`, [JSON.stringify({ ...CHANNELS_ON, member_add: 'any_member' })]);
    const q = await quad();
    const ch = await startChannel(q.aApi, [q.b.id, q.c.id]);
    const added = await q.bApi.call('post', `/messages/threads/${ch.id}/members`, { user_id: q.d.id });
    expect(added.status).toBe(201);
    await channelsOn();
  });
});
