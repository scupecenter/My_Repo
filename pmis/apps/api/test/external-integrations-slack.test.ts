import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser,
  releaseExternalIntegrationsLock, resetExternalIntegrations, startApp, superDb, Api,
} from './helpers';

// The services reach Slack through the DNS-pinned outbound transport (pinnedFetch),
// never global fetch, so the fake provider is installed at that transport seam.
// Inactive (handler null) the real transport runs unchanged, including every SSRF
// refusal the other tests rely on.
const fakeSlack = vi.hoisted(() => ({
  handler: null as null | ((url: string, method: string, body: string) => { status: number; body: string }),
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    checkWebhookUrl: async (raw: string) => (fakeSlack.handler ? null : actual.checkWebhookUrl(raw)),
    resolveWebhookUrl: async (raw: string) => (fakeSlack.handler
      ? { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }
      : actual.resolveWebhookUrl(raw)),
    requestPinnedHttpsBody: async (target: { url: URL }, opts: { method: string; body?: string }) => {
      if (!fakeSlack.handler) return actual.requestPinnedHttpsBody(target as never, opts as never);
      const r = fakeSlack.handler(target.url.toString(), opts.method, String(opts.body ?? ''));
      return { status: r.status, body: Buffer.from(r.body, 'utf8') };
    },
  };
});


/**
 * Channel chat (migration 99959): activation only after the admin enters the data. Off by default,
 * encrypted secret envelope never returned, OAuth with signed single-use state, connection test,
 * channels, threaded replies, signed inbound with dedup, decision events through the one notify
 * framework, and a queue the scheduler drains. The provider is faked in-process; no real keys.
 */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
let lockHeld = false;
let appStarted = false;
let dbStarted = false;
// Serialise on the external-integrations advisory lock and reset every kind on entry
// and exit: the suites share the global kind settings on one test database.
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  lockHeld = true;
  app = await startApp();
  appStarted = true;
  db = await superDb();
  dbStarted = true;
  const { api } = await adminApi(app, db);
  await resetExternalIntegrations(api, reason);
}, 600_000);
afterAll(async () => {
  try {
    if (appStarted && dbStarted) {
      const { api } = await adminApi(app, db);
      await resetExternalIntegrations(api, reason);
    }
  } finally {
    if (appStarted) await app.close();
    if (dbStarted) await db.end();
    if (lockHeld) await releaseExternalIntegrationsLock(lock);
  }
});

const SIGNING = 'slack-signing-secret-value';
const BOT = 'xoxb-fake-bot-token';
const CLIENT_SECRET = 'fake-client-secret-value';
const TAG = `${Date.now()}`;
const reason = 'channel chat test';
const envelope = JSON.stringify({
  webhook_url: 'https://127.0.0.1:1/hook', signing_secret: SIGNING, client_secret: CLIENT_SECRET,
});
const config = {
  channel: '#general', workspace_name: 'Acme', notify_on: ['task_created', 'decision_recorded', 'decision_approved'],
  oauth_client_id: '123.456', oauth_redirect_uri: 'https://example.test/api/v1/integrations/slack/oauth/callback',
};

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function slackEvent(payload: Record<string, unknown>, secret: string | null = SIGNING, tsOffset = 0) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000) + tsOffset);
  const req = request(app.getHttpServer()).post(`${API}/integrations/slack/events`).set('Content-Type', 'application/json');
  if (secret !== null) {
    req.set('X-Slack-Request-Timestamp', ts);
    req.set('X-Slack-Signature', `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`);
  }
  return req.send(raw);
}

/** Fake provider: auth.test, conversations.list, chat.postMessage, chat.unfurl, oauth.v2.access. */
function fakeProvider(opts: { authOk?: boolean; oauthOk?: boolean } = {}) {
  const calls: { url: string; body: string }[] = [];
  fakeSlack.handler = (url, _method, body) => {
    calls.push({ url, body });
    const json = (data: Record<string, unknown>) => ({ status: 200, body: JSON.stringify(data) });
    if (url.includes('/auth.test')) return json(opts.authOk === false ? { ok: false, error: 'invalid_auth' } : { ok: true, team: 'Acme', team_id: 'T1', user_id: 'Ubot' });
    if (url.includes('/conversations.list')) return json({ ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, is_member: true, num_members: 3 }] });
    if (url.includes('/chat.postMessage')) return json({ ok: true, ts: '1700000000.000100', channel: 'C1' });
    if (url.includes('/chat.unfurl')) return json({ ok: true });
    if (url.includes('/oauth.v2.access')) {
      return json(opts.oauthOk === false
        ? { ok: false, error: 'invalid_code' }
        : { ok: true, access_token: BOT, bot_user_id: 'Ubot', team: { id: 'T1', name: 'Acme' } });
    }
    return json({ ok: false, error: 'unknown_method' });
  };
  return { calls, restore: () => { fakeSlack.handler = null; } };
}

/** Save OFF, Test Connection (fake provider) for the fingerprint proof, then enable. */
async function enableSlack(api: Api,
  config: Record<string, unknown>, secret?: string) {
  const off = await api.call('put', '/settings/integrations/external/slack',
    { enabled: false, config, ...(secret ? { secret } : {}), reason });
  if (off.status !== 200) return off;
  const fake = fakeProvider();
  try {
    const tested = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
    if (tested.body.ok !== true) return tested;
  } finally { fake.restore(); }
  return api.call('put', '/settings/integrations/external/slack', { enabled: true, config, reason });
}

describe('channel chat integration (99959)', () => {
  it('off refuses notify/test/channels/oauth; enabling names the missing channel and secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/slack/oauth/authorization', { reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/slack/messages')).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/slack/channels')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/slack/test-message', { reason })).status).toBe(403);

    const noChannel = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: {}, secret: envelope, reason });
    expect(noChannel.status).toBe(422);
    expect(JSON.stringify(noChannel.body)).toContain('channel');
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config, secret: 'not-json', reason })).status).toBe(422);

    const saved = await enableSlack(api, config, envelope);
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SIGNING);
    expect(JSON.stringify(saved.body)).not.toContain(CLIENT_SECRET);
  });

  it('notify refuses an event outside notify_on; a refused provider URL is recorded failed; a decision posts once', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'sla_breach', title: 'Breach', reason })).status).toBe(422);
    const posted = await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Task created', text: 'A task was created.', reason });
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('failed');
    expect(posted.body.note).toContain('refused');

    const decision = {
      event_type: 'decision_recorded', entity_type: 'decision', local_id: `dec-${TAG}`,
      title: 'Decision recorded', text: 'Ship it.', reason,
    };
    const first = await api.call('post', '/settings/integrations/external/slack/notify', decision);
    expect(first.status).toBe(200);
    const again = await api.call('post', '/settings/integrations/external/slack/notify', decision);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.duplicate).toBe(true);
  });

  it('connection test without a bot token states the webhook-only check and is recorded; channels need a bot token', async () => {
    const { api } = await adminApi(app, db);
    const test = await api.call('post', '/settings/integrations/external/slack/test-message', { reason });
    expect(test.status).toBe(200);
    expect(test.body.mode).toBe('webhook');
    expect(test.body.ok).toBe(false);
    expect(String(test.body.detail)).toContain('webhook');
    expect((await api.call('get', '/settings/integrations/external/slack/channels')).status).toBe(422);
    const list = await api.call('get', '/settings/integrations/external/slack/messages');
    const tests = (list.body.items as Record<string, unknown>[]).filter((m) => m.event_type === 'connection_test');
    expect(tests.length).toBeGreaterThan(0);
  });

  it('OAuth: bad state and a refused code fail; a good code stores the bot token encrypted, once', async () => {
    const { api } = await adminApi(app, db);
    const bad = await request(app.getHttpServer())
      .get(`${API}/integrations/slack/oauth/callback?code=x&state=bad.state`);
    expect(bad.status).toBe(401);

    const start = await api.call('post', '/settings/integrations/external/slack/oauth/authorization', { reason });
    expect(start.status).toBe(200);
    const state = new URL(start.body.authorize_url as string).searchParams.get('state');
    expect(state).toBeTruthy();

    const refused = fakeProvider({ oauthOk: false });
    try {
      const r = await request(app.getHttpServer())
        .get(`${API}/integrations/slack/oauth/callback?code=bad-code&state=${encodeURIComponent(state ?? '')}`);
      expect(r.status).toBe(422);
    } finally { refused.restore(); }

    const fake = fakeProvider();
    try {
      const ok = await request(app.getHttpServer())
        .get(`${API}/integrations/slack/oauth/callback?code=good-code&state=${encodeURIComponent(state ?? '')}`);
      expect(ok.status).toBe(200);
      expect(ok.body.ok).toBe(true);
      expect(ok.body.test_ok).toBe(true);
      expect(typeof ok.body.fingerprint).toBe('string');
      expect(ok.body.workspace_name).toBe('Acme');
      expect(JSON.stringify(ok.body)).not.toContain(BOT);
      // Replay of the same state stores nothing twice.
      const replay = await request(app.getHttpServer())
        .get(`${API}/integrations/slack/oauth/callback?code=good-code&state=${encodeURIComponent(state ?? '')}`);
      expect(replay.status).toBe(422);
    } finally { fake.restore(); }
  });

  it('with the bot token: test passes, channels list, notify and a thread reply post, dispatch drains the queue', async () => {
    const { api } = await adminApi(app, db);
    const fake = fakeProvider();
    try {
      const test = await api.call('post', '/settings/integrations/external/slack/test-message', { reason });
      expect(test.status).toBe(200);
      expect(test.body.ok).toBe(true);
      expect(test.body.mode).toBe('bot_token');
      expect(test.body.channel_found).toBe(true);

      const channels = await api.call('get', '/settings/integrations/external/slack/channels');
      expect(channels.status).toBe(200);
      expect(channels.body.items[0].name).toBe('general');

      const posted = await api.call('post', '/settings/integrations/external/slack/notify', {
        event_type: 'decision_approved', entity_type: 'decision', local_id: `dec2-${TAG}`,
        title: 'Decision approved', text: 'Approved.', channel: 'C1', reason,
      });
      expect(posted.status).toBe(200);
      expect(posted.body.status).toBe('sent');
      expect(posted.body.external_id).toBe('1700000000.000100');

      const reply = await api.call('post', '/settings/integrations/external/slack/notify', {
        event_type: 'task_created', title: 'Reply', text: 'In thread.', channel: 'C1',
        thread_ts: '1700000000.000100', reason,
      });
      expect(reply.body.status).toBe('sent');
      expect(fake.calls.some((c) => c.url.includes('/chat.postMessage') && c.body.includes('thread_ts'))).toBe(true);

      // A queued decision row (as the trigger writes it on the one
      // automation_event_outbox) drains through dispatch, once.
      await db.query(
        `INSERT INTO automation_event_outbox
           (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
         VALUES ('slack:' || md5($2), 'connector', 'slack_message',
           jsonb_build_object('connection_key', 'slack', 'direction', 'outbound',
             'channel', 'C1', 'entity_type', 'decision', 'local_id', $1::text,
             'event_type', 'decision_recorded', 'title', 'Queued decision',
             'text', 'Body.', 'payload', '{}'::jsonb),
           'connector:slack', 'pending', 0, now() + interval '100 years')`,
        [`dec3-${TAG}`, `decision_recorded:decision:dec3-${TAG}`]);
      const dispatched = await api.call('post', '/settings/integrations/external/slack/deliveries', { reason });
      expect(dispatched.status).toBe(200);
      expect(dispatched.body.messages_sent).toBeGreaterThan(0);
      const row = await db.query(
        `SELECT status FROM automation_event_outbox WHERE dedupe_key = 'slack:' || md5($1)`,
        [`decision_recorded:decision:dec3-${TAG}`]);
      expect(row.rows[0].status).toBe('done');
    } finally { fake.restore(); }
  });

  it('inbound: unsigned, bad and stale signatures are 401; challenge answered; signed event recorded once; interaction captured', async () => {
    const challenge = await slackEvent({ type: 'url_verification', challenge: `challenge-${TAG}` });
    expect(challenge.status).toBe(200);
    expect(challenge.body.challenge).toBe(`challenge-${TAG}`);

    const event = { type: 'event_callback', team_domain: 'acme', event: { type: 'message', channel: 'C1', text: `hello ${TAG}` } };
    expect((await slackEvent(event, null)).status).toBe(401);
    expect((await slackEvent(event, 'wrong-secret')).status).toBe(401);
    expect((await slackEvent(event, SIGNING, -3600)).status).toBe(401);
    const first = await slackEvent(event);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    const replay = await slackEvent(event);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);

    const payload = JSON.stringify({
      type: 'message_action', callback_id: 'slack_create_task',
      channel: { id: 'C1' }, team: { domain: 'acme' }, message: { text: `make a task ${TAG}` },
    });
    const raw = `payload=${encodeURIComponent(payload)}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const interaction = await request(app.getHttpServer())
      .post(`${API}/integrations/slack/interactions`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .set('X-Slack-Request-Timestamp', ts)
      .set('X-Slack-Signature', `v0=${createHmac('sha256', SIGNING).update(`v0:${ts}:${raw}`).digest('hex')}`)
      .send(raw);
    expect(interaction.status).toBe(200);
    expect(interaction.body.ok).toBe(true);

    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/slack/messages');
    expect(list.status).toBe(200);
    const inbound = (list.body.items as Record<string, unknown>[]).filter((m) => m.direction === 'inbound');
    expect(inbound.filter((m) => m.event_type === 'message').length).toBe(1);
    expect(inbound.some((m) => m.event_type === 'interaction:slack_create_task')).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(BOT);
  });

  it('a recorded meeting decision queues exactly one decision_recorded row', async () => {
    const { api } = await adminApi(app, db);
    await db.query(`UPDATE settings SET value = '{"enabled":true,"allow_join_links":true,"allow_maybe":true,"minutes_edit":"organizer"}'::jsonb WHERE key = 'meetings.features'`);
    const other = await makeUser(db, { assigned: true });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [other.id]);
    const created = await api.call('post', '/meetings', {
      title: `Slack decision ${TAG}`, starts_at: '2027-03-03T09:00:00Z', ends_at: '2027-03-03T10:00:00Z',
      provider: 'other', participants: [{ user_id: other.id }],
    });
    expect(created.status).toBe(201);
    const decision = await api.call('post', `/meetings/${created.body.id}/decisions`, { body: `Queue this decision ${TAG}` });
    expect(decision.status).toBe(201);
    const rows = await db.query(
      `SELECT status, subject->>'event_type' AS event_type FROM automation_event_outbox
        WHERE source = 'connector' AND subject_key = 'connector:slack'
          AND subject->>'event_type' = 'decision_recorded' AND subject->>'text' LIKE $1`,
      [`%${TAG}%`]);
    expect(rows.rows.length).toBe(1);
    expect(rows.rows[0].status).toBe('pending');
  });

  it('delete returns unconfigured: config and sealed secret wiped, off, no resurrection (DIRECT-ACT-08)', async () => {
    const { api } = await adminApi(app, db);
    const deleted = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    expect(JSON.stringify(deleted.body)).not.toContain(SIGNING);
    // Off and unconfigured: notify is refused and re-enabling without a fresh secret is refused.
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general' }, reason })).status).toBe(422);
  });

  it('test before activation (no 403 while off, notify still refused) and partial rotation merges over the sealed envelope', async () => {
    const { api } = await adminApi(app, db);
    // A raw non-envelope secret and an unknown credential key are refused, never stored.
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general' }, secret: 'not-an-envelope-xxxx', reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general' }, secret: JSON.stringify({ evil_key: 'x'.repeat(24) }), reason })).status).toBe(422);
    // Configure while OFF, then prove the stored data before activation: no 403.
    const savedOff = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general' }, secret: envelope, reason });
    expect(savedOff.status).toBe(200);
    expect(savedOff.body.enabled).toBe(false);
    expect(savedOff.body.has_secret).toBe(true);
    const testedOff = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
    expect(testedOff.status).toBe(200);
    expect(testedOff.body.enabled).toBe(false);
    expect(testedOff.body.mode).toBe('webhook');
    expect(testedOff.body.ok).toBe(false); // refused provider URL, recorded failed
    expect(JSON.stringify(testedOff.body)).not.toContain(SIGNING);
    // The real send is still refused while off.
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    // Partial rotation: bot token only. Webhook URL and signing secret must survive.
    const botToken = 'xoxb-partial-rotation-token';
    const rotated = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general', base_url: 'https://127.0.0.1:1/api' },
        secret: JSON.stringify({ bot_token: botToken }), reason });
    expect(rotated.status).toBe(200);
    expect(rotated.body.has_secret).toBe(true);
    expect(JSON.stringify(rotated.body)).not.toContain(botToken);
    const testedBot = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
    expect(testedBot.status).toBe(200);
    expect(testedBot.body.mode).toBe('bot');
    expect(testedBot.body.ok).toBe(false); // refused API base URL, recorded failed
    // Activate with no new secret, then prove the signing secret survived the rotation.
    const enabled = await enableSlack(api, { channel: '#general', base_url: 'https://127.0.0.1:1/api' });
    expect(enabled.status).toBe(200);
    const challenge = await slackEvent({ type: 'url_verification', challenge: `challenge-partial-${TAG}` });
    expect(challenge.status).toBe(200);
    expect(challenge.body.challenge).toBe(`challenge-partial-${TAG}`);
    // Removing only the bot token (empty string) leaves the webhook in place: mode falls back.
    // Rotating the secret while on needs a fresh test: save OFF, test, re-enable.
    const clearedBotOff = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general' }, secret: JSON.stringify({ bot_token: '' }), reason });
    expect(clearedBotOff.status).toBe(200);
    const clearedBot = await enableSlack(api, { channel: '#general' });
    expect(clearedBot.status).toBe(200);
    const testedWebhook = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
    expect(testedWebhook.status).toBe(200);
    expect(testedWebhook.body.enabled).toBe(true);
    expect(testedWebhook.body.mode).toBe('webhook');
    // Leave unconfigured, as the delete door promises.
    const deleted = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.has_secret).toBe(false);
    // A signing secret alone verifies inbound events but cannot send: enabling is refused
    // until a webhook URL or bot token is saved, so activation is never half-dead.
    const signingOnly = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: { channel: '#general' }, secret: JSON.stringify({ signing_secret: SIGNING }), reason });
    expect(signingOnly.status).toBe(200);
    expect(signingOnly.body.has_secret).toBe(true);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general' }, reason })).status).toBe(422);
    const cleaned = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(cleaned.status).toBe(200);
    expect(cleaned.body.has_secret).toBe(false);
  });

  it('thread replies: an app mention is answered in-thread when enabled; bot messages never are', async () => {
    const { api } = await adminApi(app, db);
    const saved = await enableSlack(api, { ...config, thread_replies_enabled: true, thread_reply_text: 'On it.', bot_user_id: 'Ubot' }, JSON.stringify({ webhook_url: 'https://127.0.0.1:1/hook', bot_token: BOT, signing_secret: SIGNING, client_secret: CLIENT_SECRET }));
    expect(saved.status).toBe(200);
    const fake = fakeProvider();
    try {
      const mention = await slackEvent({
        type: 'event_callback', team_domain: 'acme',
        event: { type: 'app_mention', channel: 'C1', user: 'U1', text: `<@Ubot> hello ${TAG}`, ts: '1700000001.000100' },
      });
      expect(mention.status).toBe(200);
      expect(mention.body.thread_reply).toBe(true);
      expect(fake.calls.some((c) => c.url.includes('/chat.postMessage')
        && c.body.includes('thread_ts') && c.body.includes('1700000001.000100') && c.body.includes('On it.'))).toBe(true);
      const before = fake.calls.filter((c) => c.url.includes('/chat.postMessage')).length;
      const botMsg = await slackEvent({
        type: 'event_callback', team_domain: 'acme',
        event: { type: 'message', subtype: 'bot_message', bot_id: 'B1', channel: 'C1', text: `bot ${TAG}`, ts: '1700000002.000100' },
      });
      expect(botMsg.status).toBe(200);
      expect(fake.calls.filter((c) => c.url.includes('/chat.postMessage')).length).toBe(before);
    } finally { fake.restore(); }
    const cleaned = await api.call('put', '/settings/integrations/external/slack', {
      enabled: false, config: {}, clear_secret: true, reason });
    expect(cleaned.status).toBe(200);
  });

  it('slash commands: signed help/status recorded once, bad signature 401, disabled switch answers plainly', async () => {
    const { api } = await adminApi(app, db);
    const saved = await enableSlack(api, { ...config, commands_enabled: true, command_name: '/epm' }, envelope);
    expect(saved.status).toBe(200);
    const command = (text: string, secret: string = SIGNING, trigger = `trig-${TAG}-${text}`) => {
      const raw = new URLSearchParams({
        command: '/epm', text, user_id: 'U1', channel_id: 'C1', team_id: 'T-kind',
        team_domain: 'acme', trigger_id: trigger,
        response_url: 'https://hooks.slack.com/commands/T-kind/1/x',
      }).toString();
      const ts = String(Math.floor(Date.now() / 1000));
      return request(app.getHttpServer()).post(`${API}/integrations/slack/commands`)
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('X-Slack-Request-Timestamp', ts)
        .set('X-Slack-Signature', `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`)
        .send(raw);
    };
    expect((await command('help', 'wrong-secret')).status).toBe(401);
    const help = await command('help');
    expect(help.status).toBe(200);
    expect(help.body.response_type).toBe('ephemeral');
    expect(help.body.text).toContain('/epm status');
    expect(help.body.duplicate).toBe(false);
    const replay = await command('help');
    expect(replay.body.duplicate).toBe(true);
    const status = await command('status');
    expect(status.body.text).toContain('Channel chat is enabled');
    expect(JSON.stringify(status.body)).not.toContain(SIGNING);
    const unknown = await command('frobnicate');
    expect(unknown.body.text).toContain('Unknown subcommand');
    const list = await api.call('get', '/settings/integrations/external/slack/messages');
    const cmds = (list.body.items as Record<string, unknown>[]).filter((m) => String(m.event_type).startsWith('command:'));
    expect(cmds.filter((m) => m.event_type === 'command:help').length).toBe(1);
    expect(cmds.some((m) => m.event_type === 'command:status')).toBe(true);
    const off = await api.call('put', '/settings/integrations/external/slack', {
      enabled: true, config: { ...config, commands_enabled: false, command_name: '/epm' }, reason,
    });
    expect(off.status).toBe(200);
    const disabled = await command('ping', SIGNING, `trig-off-${TAG}`);
    expect(disabled.body.text).toContain('disabled in Settings');
    const cleaned = await api.call('put', '/settings/integrations/external/slack', {
      enabled: false, config: {}, clear_secret: true, reason });
    expect(cleaned.status).toBe(200);
  });

  it('test-connection rejects a wrong bot token through the real auth.test protocol', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/slack', {
      enabled: false, config: { channel: '#general' },
      secret: JSON.stringify({ bot_token: 'xoxb-wrong-token-value', signing_secret: SIGNING }), reason,
    });
    expect(saved.status).toBe(200);
    const fake = fakeProvider({ authOk: false });
    try {
      const tested = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
      expect(tested.status).toBe(200);
      expect(tested.body.ok).toBe(false);
      expect(tested.body.mode).toBe('bot');
      expect(JSON.stringify(tested.body.checks)).toContain('invalid_auth');
      expect(fake.calls.some((c) => c.url.includes('/auth.test'))).toBe(true);
    } finally { fake.restore(); }
    const cleaned = await api.call('put', '/settings/integrations/external/slack', {
      enabled: false, config: {}, clear_secret: true, reason });
    expect(cleaned.status).toBe(200);
  });
});
