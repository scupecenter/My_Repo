import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MailService } from '../src/mail/mail.service';
import type { MailMessage } from '../src/mail/mail.service';
import { Api, loggedIn, makeAdmin, makeUser, startApp, superDbFor, TestUser } from './helpers';

// External channels (migration 8078, contract 0.15.9879; design docs/spec/connect-external-channel.md): the guarded
// master door connect.features.external_channels (OFF by default), a channel flagged external at creation
// (irreversible, `external: true` on POST /messages/channels), guests invited by email (the token rides the invite
// mail, only its sha256 is stored), the public accept (a limited account: no assignment, no manager/reports, so the
// existing msg_start gate keeps it from starting DMs; it sees only the channel through the participant scope), the
// email bridge inbound door (sender must be a guest, plain text), the digest doors and the access sweep
// (guest_session_days), guest mentions/presence suppression, and the settings door.
// Stacked on the M1/M2 + FT-10 + reactions + search + pins + channel-threads + presence + link-previews + drafts chain.

let app: NestExpressApplication;
let db: Pg;
const sent: { to: string; m: MailMessage }[] = [];

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_CEXT as string });
  db = await superDbFor('CEXT');
  vi.spyOn(app.get(MailService), 'sendToAddress').mockImplementation(async (to: string, m: MailMessage) => {
    sent.push({ to, m });
    return null;
  });
});
afterAll(async () => {
  await app.close();
  await db.end();
});

interface Trio { a: TestUser; b: TestUser; c: TestUser; aApi: Api; bApi: Api; cApi: Api }
async function trio(): Promise<Trio> {
  const a = await makeUser(db, { assigned: true });
  const b = await makeUser(db, { assigned: true });
  const c = await makeUser(db, { assigned: true });
  return { a, b, c, aApi: await loggedIn(app, a), bApi: await loggedIn(app, b), cApi: await loggedIn(app, c) };
}

const FEATURES_ON = { enabled: true, allow_edit: true, allow_delete: true, allow_forward: true, show_read_state: true };
const CHANNELS_ON = { enabled: true, max_members: 50, member_add: 'creator_admin', allow_rename: true, allow_archive: true };
const EXT_ON = { enabled: true, allowed_inviter_roles: ['channel_admin'], guest_session_days: 30, email_bridge: true, digest_frequency: 'hourly', max_guests_per_channel: 50 };
const msgOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'messaging.features'`, [JSON.stringify(FEATURES_ON)]);
const channelsOn = () => db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'channels.features'`, [JSON.stringify(CHANNELS_ON)]);
const extOn = (over: Record<string, unknown> = {}) =>
  db.query(`UPDATE settings SET value = $1::jsonb, updated_at = now() WHERE key = 'connect.features.external_channels'`, [JSON.stringify({ ...EXT_ON, ...over })]);
const extOff = () => db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb, updated_at = now() WHERE key = 'connect.features.external_channels'`);

beforeAll(async () => { await msgOn(); await channelsOn(); });

let seq = 0;
const fresh = (): string => `guest.${Date.now().toString(36)}${seq++}${Math.random().toString(36).slice(2, 6)}@example.test`;
const STRONG = 'Violet-Harbor-Lantern-77';
const pub = () => new Api(app);
const tokenOf = (to: string): string => {
  const m = [...sent].reverse().find((x) => x.to === to);
  const t = /\/connect\/accept\/([A-Za-z0-9_-]{43})/.exec(m?.m.text ?? '')?.[1];
  if (!t) throw new Error('no external invite mail for ' + to);
  return t;
};

const startChannel = async (api: Api, memberIds: string[], external: boolean, subject = 'Partner channel') => {
  const r = await api.call('post', '/messages/channels', { member_ids: memberIds, subject, body: 'First post', ...(external ? { external: true } : {}) });
  return r;
};
const threadOf = async (api: Api, id: string) =>
  (await api.call('get', `/messages/threads/${id}`)).body as { is_external: boolean; replies: { id: string; body: string; mentions: unknown[]; author: { id: string } }[] };

const makeExternalChannel = async (q: Trio): Promise<string> => {
  const r = await startChannel(q.aApi, [q.b.id, q.c.id], true);
  expect(r.status).toBe(201);
  return r.body.id as string;
};
const invite = async (q: Trio, channel: string, email: string) => q.aApi.call('post', `/messages/threads/${channel}/external/invites`, { email });
const accept = async (token: string, email: string, password = STRONG) => {
  const r = await pub().call('post', '/messages/external/accept', { token, display_name: `Guest ${email.split('@')[0]}`, password });
  return r;
};
const guestLogin = async (email: string, password = STRONG): Promise<{ user: TestUser; api: Api }> => {
  const row = (await db.query('SELECT id FROM users WHERE lower(email) = lower($1)', [email])).rows[0];
  const user: TestUser = { id: row.id as string, email, employeeId: '', phone: '', password, name: '' };
  return { user, api: await loggedIn(app, user) };
};

describe('the connect.features.external_channels switch', () => {
  it('is off by default: the features read is closed, external creation and invites refuse 403', async () => {
    await extOff();
    const q = await trio();
    expect((await q.aApi.call('get', '/messages/external/features')).body.enabled).toBe(false);
    expect((await startChannel(q.aApi, [q.b.id, q.c.id], true)).status).toBe(403);
    const plain = await startChannel(q.aApi, [q.b.id, q.c.id], false);
    expect(plain.status).toBe(201);
    expect((await invite(q, plain.body.id, fresh())).status).toBe(403);
    await extOn();
  });

  it('the settings door: read-only for a plain user, unknown keys and bad values 422, If-Match 428/412, audited update', async () => {
    await extOn();
    const q = await trio();
    const plain = await q.aApi.call('get', '/settings/connect-external-channels');
    expect(plain.status).toBe(200);
    expect(plain.body.can_edit).toBe(false);
    await q.aApi.stepUp(q.a.password);
    expect((await q.aApi.call('put', '/settings/connect-external-channels', { reason: 'Not allowed', value: { enabled: false } }, { 'If-Match': plain.headers['etag'] as string })).status).toBe(403);
    const adminUser = await makeAdmin(db);
    const admin = await loggedIn(app, adminUser);
    await admin.stepUp(adminUser.password);
    const cur = await admin.call('get', '/settings/connect-external-channels');
    const tag = cur.headers['etag'] as string;
    expect((await admin.call('put', '/settings/connect-external-channels', { reason: 'Trying a bad key', value: { nope: true } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-external-channels', { reason: 'Bad days', value: { guest_session_days: 0 } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-external-channels', { reason: 'Bad digest', value: { digest_frequency: 'minutely' } }, { 'If-Match': tag })).status).toBe(422);
    expect((await admin.call('put', '/settings/connect-external-channels', { reason: 'No tag', value: { enabled: true } })).status).toBe(428);
    const ok = await admin.call('put', '/settings/connect-external-channels', { reason: 'A smaller cap', value: { max_guests_per_channel: 5 } }, { 'If-Match': tag });
    expect(ok.status).toBe(200);
    expect(ok.body.max_guests_per_channel).toBe(5);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'connect_external_channels_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows).toHaveLength(1);
    const stale = await admin.call('put', '/settings/connect-external-channels', { reason: 'Stale tag', value: { max_guests_per_channel: 7 } }, { 'If-Match': tag });
    expect(stale.status).toBe(412);
    await admin.call('put', '/settings/connect-external-channels', { reason: 'Back to defaults', value: EXT_ON }, { 'If-Match': ok.headers['etag'] as string });
  });
});

describe('external channels', () => {
  it('carries the flag and the mail token; the flag never flips; a stranger sees 404', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    expect((await threadOf(q.aApi, id)).is_external).toBe(true);
    const list = (await q.aApi.call('get', '/messages/threads?limit=50')).body as { items: { id: string; is_external: boolean }[] };
    expect(list.items.find((t) => t.id === id)?.is_external).toBe(true);
    const tok = (await db.query('SELECT external_mail_token FROM message_threads WHERE id = $1', [id])).rows[0].external_mail_token as string;
    expect(tok).toMatch(/^[0-9a-f]{24}$/);
    const flip = await db.query('UPDATE message_threads SET is_external = false WHERE id = $1', [id]).catch((e: { message: string }) => e.message);
    expect(String(flip)).toContain('an external channel stays external');
    const plain = await startChannel(q.aApi, [q.b.id, q.c.id], false);
    expect((await threadOf(q.aApi, plain.body.id)).is_external).toBe(false);
    const stranger = await loggedIn(app, await makeUser(db, { assigned: true }));
    expect((await stranger.call('get', `/messages/threads/${id}`)).status).toBe(404);
    expect((await stranger.call('get', `/messages/threads/${id}/external`)).status).toBe(404);
  });

  it('the members tab: the admin reads guests, invites and the mail token; a plain member reads guests without the token', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    expect((await invite(q, id, email)).status).toBe(201);
    const adm = await q.aApi.call('get', `/messages/threads/${id}/external`);
    expect(adm.status).toBe(200);
    expect(adm.body.is_external).toBe(true);
    expect(adm.body.mail_token).toMatch(/^[0-9a-f]{24}$/);
    expect(adm.body.invites.map((i: { email: string }) => i.email)).toContain(email);
    const mem = await q.bApi.call('get', `/messages/threads/${id}/external`);
    expect(mem.status).toBe(200);
    expect(mem.body.mail_token).toBeNull();
    expect(mem.body.invites).toBeNull();
  });
});

describe('inviting and accepting', () => {
  it('invites by email (sha256 stored, token only in the mail), refuses the unqualified, duplicates and members', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    expect((await q.bApi.call('post', `/messages/threads/${id}/external/invites`, { email: fresh() })).status).toBe(403);
    const email = fresh();
    const r = await invite(q, id, email);
    expect(r.status).toBe(201);
    const inv = (await db.query('SELECT token_hash FROM external_channel_invites WHERE id = $1', [r.body.id])).rows[0];
    expect(inv.token_hash as string).toMatch(/^[0-9a-f]{64}$/);
    expect(inv.token_hash as string).not.toContain(tokenOf(email));
    const audit = await db.query(`SELECT actor_id FROM audit_log WHERE action = 'connect_external_invite' AND entity_id = $1`, [r.body.id]);
    expect(audit.rows[0].actor_id).toBe(q.a.id);
    expect((await invite(q, id, email)).status).toBe(409);
    expect((await invite(q, id, q.b.email)).status).toBe(422);
  });

  it('accept: bad token 400, weak password 422, a limited account that sees exactly the channel; the link works once', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    await invite(q, id, email);
    const token = tokenOf(email);
    expect((await pub().call('post', '/messages/external/accept', { token: 'x'.repeat(43), display_name: 'Nobody', password: STRONG })).status).toBe(400);
    expect((await pub().call('post', '/messages/external/accept', { token, display_name: 'Guest', password: 'short' })).status).toBe(422);
    const ok = await accept(token, email);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ created: true, channel_id: id });
    const u = (await db.query('SELECT status FROM users WHERE lower(email) = lower($1)', [email])).rows[0];
    expect(u.status).toBe('active');
    const p = (await db.query('SELECT is_guest, invited_email FROM message_participants WHERE thread_id = $1 AND invited_email = lower($2)', [id, email])).rows[0];
    expect(p.is_guest).toBe(true);
    expect((await accept(token, email)).status).toBe(400);
    const audit = await db.query(`SELECT 1 FROM audit_log WHERE action = 'connect_external_accept' AND entity_id IN (SELECT id::text FROM external_channel_invites WHERE email = lower($1))`, [email]);
    expect(audit.rows).toHaveLength(1);

    const { user, api: gApi } = await guestLogin(email);
    expect(user.id).toBeTruthy();
    const t = await threadOf(gApi, id);
    expect(t.is_external).toBe(true);
    const list = (await gApi.call('get', '/messages/threads?limit=50')).body as { items: { id: string }[] };
    expect(list.items.map((x) => x.id)).toEqual([id]);
    // The limited account: no manager and no reports, so the ordinary msg_start gate refuses a DM.
    expect((await gApi.call('post', '/messages/threads', { to_user_id: q.b.id, subject: 'DM', body: 'hi' })).status).toBe(403);
  });

  it('a guest replies but never mentions and never sees presence', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    await invite(q, id, email);
    await accept(tokenOf(email), email);
    const { user, api: gApi } = await guestLogin(email);
    const reply = await gApi.call('post', `/messages/threads/${id}/replies`, { body: 'Hello from outside', mention_user_ids: [q.b.id] });
    expect(reply.status).toBe(201);
    const mine = (reply.body as { replies: { body: string; mentions: unknown[]; author: { id: string } }[] }).replies.find((r) => r.body === 'Hello from outside');
    expect(mine?.author.id).toBe(user.id);
    expect(mine?.mentions).toEqual([]);
    const presence = await gApi.call('get', `/meetings/presence?users=${q.b.id}`);
    expect(presence.status).toBe(200);
    expect(presence.body[q.b.id]).toBeUndefined();
  });

  it('revoke kills the link; a guest leaves through the external door, never the member door', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const e1 = fresh();
    const r1 = await invite(q, id, e1);
    expect((await q.aApi.call('post', `/messages/external/invites/${r1.body.id}/revoke`)).status).toBe(201);
    expect((await accept(tokenOf(e1), e1)).status).toBe(400);
    const e2 = fresh();
    await invite(q, id, e2);
    await accept(tokenOf(e2), e2);
    const { user } = await guestLogin(e2);
    expect((await q.aApi.call('delete', `/messages/threads/${id}/members/${user.id}`)).status).toBe(422);
    expect((await q.aApi.call('delete', `/messages/threads/${id}/external/guests/${user.id}`)).status).toBe(200);
    const p = (await db.query('SELECT left_at FROM message_participants WHERE thread_id = $1 AND user_id = $2', [id, user.id])).rows[0];
    expect(p.left_at).not.toBeNull();
    const audits = await db.query(`SELECT action FROM audit_log WHERE action IN ('connect_external_revoke', 'connect_external_remove') AND entity_id IN ($1, $2)`, [r1.body.id, id]);
    expect(audits.rows.map((x: { action: string }) => x.action).sort()).toEqual(['connect_external_remove', 'connect_external_revoke']);
  });
});

describe('the email bridge and the digest', () => {
  it('posts a guest mail as their message and refuses a stranger, an unknown token and an empty body', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    await invite(q, id, email);
    await accept(tokenOf(email), email);
    const { user } = await guestLogin(email);
    const tok = (await db.query('SELECT external_mail_token FROM message_threads WHERE id = $1', [id])).rows[0].external_mail_token as string;
    const posted = await pub().call('post', '/messages/external-in', { token: tok, from: email, subject: 'Re: Partner channel', body: 'Answer by mail' });
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('posted');
    const t = await threadOf(q.aApi, id);
    const m = t.replies.find((x) => x.body === 'Answer by mail');
    expect(m?.author.id).toBe(user.id);
    expect((await pub().call('post', '/messages/external-in', { token: tok, from: fresh(), body: 'not a guest' })).body.status).toBe('refused');
    expect((await pub().call('post', '/messages/external-in', { token: 'deadbeef', from: email, body: 'wrong token' })).body.status).toBe('refused');
    expect((await pub().call('post', '/messages/external-in', { token: tok, from: email, body: '  ' })).body.status).toBe('refused');
  });

  it('the digest door names the due guests and the send mails and marks them', async () => {
    await extOn();
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    await invite(q, id, email);
    await accept(tokenOf(email), email);
    const { user } = await guestLogin(email);
    await q.aApi.call('post', `/messages/threads/${id}/replies`, { body: 'News for the digest' });
    await db.query('UPDATE message_participants SET last_digest_at = now() - interval \'2 hours\' WHERE thread_id = $1 AND user_id = $2', [id, user.id]);
    const due = await db.query('SELECT * FROM msg_external_digest_due()');
    expect(due.rows.some((r: { msg_external_digest_due: { user_id: string } }) => r.msg_external_digest_due.user_id === user.id)).toBe(true);
    await db.query(`SELECT msg_external_digest_send($1::uuid, $2::uuid, 'Sham PMIS: new messages', 'a digest body')`, [id, user.id]);
    const mail = await db.query(`SELECT kind, to_address FROM mail_outbox WHERE kind = 'connect.external_digest' AND to_address = lower($1)`, [email]);
    expect(mail.rows).toHaveLength(1);
    const mark = (await db.query('SELECT last_digest_at FROM message_participants WHERE thread_id = $1 AND user_id = $2', [id, user.id])).rows[0];
    expect(Date.now() - new Date(mark.last_digest_at as string).getTime()).toBeLessThan(60_000);
  });

  it('the access sweep parts a guest whose acceptance is older than guest_session_days', async () => {
    await extOn({ guest_session_days: 1 });
    const q = await trio();
    const id = await makeExternalChannel(q);
    const email = fresh();
    await invite(q, id, email);
    await accept(tokenOf(email), email);
    const { user } = await guestLogin(email);
    await db.query(`UPDATE external_channel_invites SET accepted_at = now() - interval '2 days' WHERE channel_id = $1 AND email = lower($2)`, [id, email]);
    const n = await db.query('SELECT msg_external_expire_due() AS n');
    expect(n.rows[0].n).toBeGreaterThanOrEqual(1);
    const p = (await db.query('SELECT left_at FROM message_participants WHERE thread_id = $1 AND user_id = $2', [id, user.id])).rows[0];
    expect(p.left_at).not.toBeNull();
    await extOn();
  });
});

describe('housekeeping', () => {
  it('external_channel_invites is KEEP in the data reset plan', async () => {
    const def = await db.query(`SELECT pg_get_functiondef('public.data_reset_plan()'::regprocedure) AS d`);
    expect(def.rows[0].d as string).toContain("'external_channel_invites'");
  });
});
