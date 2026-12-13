import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** Team chat (migration 9619): off by default, admin-activated, HMAC inbound, dedup. */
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

const SECRET = 'test-integration-secret-0123456789';
const INBOUND_TOKEN = 'test-teams-inbound-token-0123456789';
const TAG = `${Date.now()}`;
const reason = 'team chat test';
const envelope = JSON.stringify({ webhook_url: 'https://127.0.0.1:1/hook', security_token: INBOUND_TOKEN });

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function teamsWebhook(payload: Record<string, unknown>, token: string | null = INBOUND_TOKEN) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}/integrations/teams/webhook`).set('Content-Type', 'application/json');
  if (token !== null) req.set('Authorization', `HMAC ${createHmac('sha256', token).update(raw).digest('base64')}`);
  return req.send(raw);
}

describe('team chat integration (9619)', () => {
  it('off refuses notify; enabling needs a channel and a secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/teams/messages')).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: {}, secret: envelope, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General' }, reason })).status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General', notify_on: ['task_created'] }, secret: envelope, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(INBOUND_TOKEN);
  });

  it('notify refuses an event outside notify_on; a refused provider URL is recorded failed', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'sla_breach', title: 'Breach', reason })).status).toBe(422);
    const posted = await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'task_created', title: 'Task created', text: 'A task was created.', reason });
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('failed');
    expect(posted.body.note).toContain('refused');
  });

  it('inbound: unsigned is 401, bad signature is 401, a signed event is recorded once and a replay is a duplicate', async () => {
    const payload = { channel: 'General', event_type: 'message', title: 'Hi', text: `hello ${TAG}` };
    expect((await teamsWebhook(payload, null)).status).toBe(401);
    expect((await teamsWebhook(payload, 'wrong-token')).status).toBe(401);
    const first = await teamsWebhook(payload);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    const replay = await teamsWebhook(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/teams/messages');
    expect(list.status).toBe(200);
    const inbound = (list.body.items as Record<string, unknown>[]).filter((m) => m.direction === 'inbound');
    expect(inbound.length).toBe(1);
    expect(inbound[0]?.status).toBe('processed');
  });
});
