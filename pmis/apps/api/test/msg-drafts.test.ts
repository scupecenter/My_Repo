import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDb, TestUser } from './helpers';

// Message drafts (migration 8077, contract 0.15.9878; design docs/spec/connect-external-drafts.md): the guarded master
// door connect.features.drafts (OFF by default: no draft saves, no payload carries one), one draft per thread per author
// (personal and private: the row's only reader is its author, never an audit row), the msg_draft_put door (an empty body
// clears; archived and muted threads keep the draft read-only), the clear on send inside msg_reply, the payload marks
// (MessageThread.my_draft for the composer restore, MessageThreadSummary.draft for the list), and the settings door.
// Stacked on the M1/M2 + FT-10 + reactions + search + pins + channel-threads + presence + link-previews chain.

let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  // Leave the switches as the seed left them: files that assume the closed defaults (messages.test.ts) run after this one.
  await msgOff().catch(() => undefined);
  await drOff().catch(() => undefined);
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
const DR_ON = { enabled: true, max_draft_chars: 10000, save_debounce_ms: 1500 };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const msgOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'messaging.features'`);
const drOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.drafts'`, [JSON.stringify({ ...DR_ON, ...over })]);
const drOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.drafts'`);

beforeAll(msgOn);

const sendThread = async (q: Pair, body: string) =>
  (await q.aApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'Drafts', body })).body as { id: string };
const threadOf = async (api: Api, id: string) =>
  (await api.call('get', `/messages/threads/${id}`)).body as {
    my_draft: { body: string; attachment_ids: string[]; updated_at: string } | null;
    replies: { id: string; body: string }[];
  };
const listOf = async (api: Api) =>
  (await api.call('get', '/messages/threads?limit=50')).body as {
    items: { id: string; draft: { body: string; updated_at: string } | null }[];
  };

describe('the connect.features.drafts switch', () => {
  it('is off by default: no draft saves, the payloads carry none, the features read is closed', async () => {
    await drOff();
    const q = await pair();
    expect((await q.aApi.call('get', '/messages/drafts/features')).body.enabled).toBe(false);
    const th = await sendThread(q, 'a plain thread');
    const put = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'not saved' });
    expect(put.status).toBe(403);
    expect((await threadOf(q.aApi, th.id)).my_draft).toBeNull();
    const items = (await listOf(q.aApi)).items;
    expect(items.find((i) => i.id === th.id)?.draft ?? null).toBeNull();
  });

  it('the settings door: read-only for a plain user, unknown keys 422, If-Match 428/412, audited update', async () => {
    await drOn();
    const q = await pair();
    const plain = await q.aApi.call('get', '/settings/connect-drafts');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    await q.aApi.stepUp(q.a.password);
    expect((await q.aApi.call('put', '/settings/connect-drafts', { reason: 'Not allowed', value: { enabled: false } }, { 'If-Match': plain.headers['etag'] as string })).status).toBe(403);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-drafts');
    const tag = cur.headers['etag'] as string;
    expect((await admin.call('put', '/settings/connect-drafts', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-drafts', { reason: 'Bad cap', value: { max_draft_chars: 50 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-drafts', { reason: 'Bad debounce', value: { save_debounce_ms: 100 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-drafts', { reason: 'No tag', value: { enabled: true } })).status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-drafts', { reason: 'A shorter cap', value: { max_draft_chars: 2000 } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.max_draft_chars).toBe(2000);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_drafts_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-drafts', { reason: 'Stale tag', value: { max_draft_chars: 3000 } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-drafts', { reason: 'Back to defaults', value: DR_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});

describe('the draft lifecycle', () => {
  it('saves, overwrites (one row per thread per author), and rides both payloads', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'draft me');
    const put = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'half a thought' });
    expect(put.status).toBe(200);
    expect(put.body.my_draft.body).toBe('half a thought');
    const again = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'half a thought, revised', attachment_ids: [] });
    expect(again.status).toBe(200);
    expect(again.body.my_draft.body).toBe('half a thought, revised');
    const rows = await db.query(`SELECT count(*)::int AS n FROM message_drafts WHERE thread_id = $1`, [th.id]);
    expect(rows.rows[0]!.n).toBe(1);
    expect((await threadOf(q.aApi, th.id)).my_draft?.body).toBe('half a thought, revised');
    const items = (await listOf(q.aApi)).items;
    expect(items.find((i) => i.id === th.id)?.draft?.body).toBe('half a thought, revised');
  });

  it('is personal and private: the partner sees no trace of it', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'private words');
    await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'only mine' });
    expect((await threadOf(q.bApi, th.id)).my_draft).toBeNull();
    const items = (await listOf(q.bApi)).items;
    expect(items.find((i) => i.id === th.id)?.draft ?? null).toBeNull();
    const rows = await db.query(`SELECT user_id::text AS u FROM message_drafts WHERE thread_id = $1`, [th.id]);
    expect(rows.rows.map((r: { u: string }) => r.u)).toEqual([q.a.id]);
  });

  it('an empty body clears the draft', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'clear me');
    await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'temporary' });
    const cleared = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.my_draft).toBeNull();
    const rows = await db.query(`SELECT count(*)::int AS n FROM message_drafts WHERE thread_id = $1`, [th.id]);
    expect(rows.rows[0]!.n).toBe(0);
  });

  it('a send clears the draft (inside msg_reply)', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'send me');
    await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'about to send' });
    const sent = await q.aApi.call('post', `/messages/threads/${th.id}/replies`, { body: 'about to send' });
    expect(sent.status).toBe(201);
    expect(sent.body.my_draft).toBeNull();
    expect(sent.body.replies.map((r: { body: string }) => r.body)).toContain('about to send');
    const rows = await db.query(`SELECT count(*)::int AS n FROM message_drafts WHERE thread_id = $1`, [th.id]);
    expect(rows.rows[0]!.n).toBe(0);
  });

  it('refuses a stranger (403) and an over-cap body (422)', async () => {
    await drOn({ max_draft_chars: 120 });
    const q = await pair();
    const th = await sendThread(q, 'guarded');
    const stranger = await makeUser(db, { assigned: true });
    const strangerApi = await loggedIn(app, stranger);
    expect((await strangerApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'intruder' })).status).toBe(404);
    const tooLong = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'x'.repeat(121) });
    expect(tooLong.status).toBe(422);
    const atCap = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'x'.repeat(120) });
    expect(atCap.status).toBe(200);
    await drOn();
  });

  it('a muted thread keeps its draft read-only: updates refuse 422, the old draft stays readable, clearing works', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'mute me');
    await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'before the mute' });
    const mute = await q.aApi.call('put', `/messages/threads/${th.id}/prefs`, { muted: true });
    expect(mute.status).toBe(200);
    const upd = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'while muted' });
    expect(upd.status).toBe(422);
    expect((await threadOf(q.aApi, th.id)).my_draft?.body).toBe('before the mute');
    const cleared = await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.my_draft).toBeNull();
  });

  it('an archived channel keeps its drafts read-only', async () => {
    await drOn();
    await db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'channels.features'`,
      [JSON.stringify({ enabled: true, max_members: 50, member_add: 'creator_admin', allow_rename: true, allow_archive: true })]);
    const q = await pair();
    const c = await makeUser(db, { assigned: true });
    const ch = (await q.aApi.call('post', '/messages/channels', { member_ids: [q.b.id, c.id], subject: 'Draft channel', body: 'opening' })).body as { id: string };
    await q.aApi.call('put', `/messages/threads/${ch.id}/draft`, { body: 'before the archive' });
    const arch = await q.aApi.call('post', `/messages/threads/${ch.id}/archive`, { archived: true });
    expect(arch.status).toBe(200);
    expect((await q.aApi.call('put', `/messages/threads/${ch.id}/draft`, { body: 'while archived' })).status).toBe(422);
    expect((await threadOf(q.aApi, ch.id)).my_draft?.body).toBe('before the archive');
  });

  it('validates the body shape: unknown keys and oversized raw bodies refuse', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'validate me');
    expect((await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'ok', nope: 1 })).status).toBe(422);
    expect((await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { attachment_ids: ['not-a-uuid'] })).status).toBe(422);
    expect((await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'x'.repeat(50001) })).status).toBe(422);
  });

  it('no audit rows for the draft itself (the design)', async () => {
    await drOn();
    const q = await pair();
    const th = await sendThread(q, 'quiet draft');
    await q.aApi.call('put', `/messages/threads/${th.id}/draft`, { body: 'unaudited' });
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1::text`, [th.id]);
    expect(audit.rows[0]!.n).toBe(0);
  });
});
