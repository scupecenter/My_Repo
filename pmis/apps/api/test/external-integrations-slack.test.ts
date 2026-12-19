import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** Channel chat (migration 12402): off by default, admin-activated, Slack-signed inbound, url_verification. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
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

describe('channel chat integration (12402)', () => {
  it('off refuses notify; enabling needs a channel and a secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);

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
});
