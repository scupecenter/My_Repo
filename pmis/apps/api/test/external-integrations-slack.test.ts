import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser,
  releaseExternalIntegrationsLock, resetExternalIntegrations, startApp, superDb, Api,
} from './helpers';

/** Channel chat (migration 9986): off by default, admin-activated, Slack-signed inbound, url_verification. */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
let lockHeld = false;
let appStarted = false;
let dbStarted = false;
// The external-integrations suites share the global kind settings on one test database:
// serialise the whole file on the advisory lock and reset every kind on entry and exit,
// so no sibling suite can enable a kind inside this file's off-by-default assertions.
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
  // Guard every step: if beforeAll failed part-way (lock wait, app start), afterAll must
  // still release whatever was acquired and never mask the original failure.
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

const SIGNING_SECRET = 'test-slack-signing-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'channel chat test';
const envelope = JSON.stringify({ webhook_url: 'https://127.0.0.1:1/hook', signing_secret: SIGNING_SECRET });

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function slackEvent(payload: Record<string, unknown>, secret: string | null = SIGNING_SECRET) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const req = request(app.getHttpServer()).post(`${API}/integrations/slack/events`).set('Content-Type', 'application/json');
  if (secret !== null) {
    req.set('X-Slack-Request-Timestamp', ts);
    req.set('X-Slack-Signature', `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`);
  }
  return req.send(raw);
}

describe('channel chat integration (9986)', () => {
  it('off refuses notify; enabling needs a channel and a secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    // Unconfigured: the connection test names what to save first (422), never a bare 403.
    expect((await api.call('post', '/settings/integrations/external/slack/test-connection', { reason })).status).toBe(422);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/slack/messages')).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: {}, secret: envelope, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general' }, reason })).status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general', notify_on: ['task_created'] }, secret: envelope, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SIGNING_SECRET);
  });

  it('connection test records a failed attempt against the refused provider URL; a viewer is refused', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/slack/test-connection', { reason })).status).toBe(403);
    const tested = await api.call('post', '/settings/integrations/external/slack/test-connection', { reason });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(false);
    expect(tested.body.mode).toBe('webhook');
    expect(JSON.stringify(tested.body)).not.toContain(SIGNING_SECRET);
    const log = await api.call('get', '/settings/integrations/external/slack/messages');
    expect(log.body.items.some((m: { event_type: string; status: string }) =>
      m.event_type === 'connection_test' && m.status === 'failed')).toBe(true);
  });

  it('notify refuses an event outside notify_on; a refused provider URL is recorded failed', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'sla_breach', title: 'Breach', reason })).status).toBe(422);
    const posted = await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Task created', text: 'A task was created.', reason });
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('failed');
    expect(posted.body.note).toContain('refused');
  });

  it('inbound: unsigned is 401, bad signature is 401, url_verification is answered, a signed event is recorded', async () => {
    const challenge = await slackEvent({ type: 'url_verification', challenge: `challenge-${TAG}` });
    expect(challenge.status).toBe(200);
    expect(challenge.body.challenge).toBe(`challenge-${TAG}`);

    const event = { type: 'event_callback', event: { type: 'message', channel: 'C1', text: `hello ${TAG}` } };
    expect((await slackEvent(event, null)).status).toBe(401);
    expect((await slackEvent(event, 'wrong-secret')).status).toBe(401);
    const first = await slackEvent(event);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/slack/messages');
    expect(list.status).toBe(200);
    const inbound = (list.body.items as Record<string, unknown>[]).filter((m) => m.direction === 'inbound');
    expect(inbound.length).toBe(1);
    expect(inbound[0]?.status).toBe('processed');
  });

  it('delete returns unconfigured: config and sealed secret wiped, off, no resurrection (DIRECT-ACT-08)', async () => {
    const { api } = await adminApi(app, db);
    const deleted = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    expect(JSON.stringify(deleted.body)).not.toContain(SIGNING_SECRET);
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
    expect(JSON.stringify(testedOff.body)).not.toContain(SIGNING_SECRET);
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
    const enabled = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general', base_url: 'https://127.0.0.1:1/api' }, reason });
    expect(enabled.status).toBe(200);
    const challenge = await slackEvent({ type: 'url_verification', challenge: `challenge-partial-${TAG}` });
    expect(challenge.status).toBe(200);
    expect(challenge.body.challenge).toBe(`challenge-partial-${TAG}`);
    // Removing only the bot token (empty string) leaves the webhook in place: mode falls back.
    const clearedBot = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general' }, secret: JSON.stringify({ bot_token: '' }), reason });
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
      { enabled: false, config: { channel: '#general' }, secret: JSON.stringify({ signing_secret: SIGNING_SECRET }), reason });
    expect(signingOnly.status).toBe(200);
    expect(signingOnly.body.has_secret).toBe(true);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: { channel: '#general' }, reason })).status).toBe(422);
    const cleaned = await api.call('put', '/settings/integrations/external/slack',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(cleaned.status).toBe(200);
    expect(cleaned.body.has_secret).toBe(false);
  });
});
