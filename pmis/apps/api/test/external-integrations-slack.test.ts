import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/**
 * Channel chat (migration 9620): activation only after the admin enters the data. Off by default,
 * encrypted secret envelope never returned, OAuth with signed single-use state, connection test,
 * channels, threaded replies, signed inbound with dedup, decision events through the one notify
 * framework, and a queue the scheduler drains. The provider is faked in-process; no real keys.
 */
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
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    calls.push({ url, body: String(init?.body ?? '') });
    const json = (data: Record<string, unknown>) => new Response(JSON.stringify(data), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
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
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = realFetch; } };
}

describe('channel chat integration (9620)', () => {
  it('off refuses notify/test/channels/oauth; enabling names the missing channel and secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/slack/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/slack/oauth/start', { reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/slack/messages')).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/slack/channels')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/slack/test', { reason })).status).toBe(403);

    const noChannel = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config: {}, secret: envelope, reason });
    expect(noChannel.status).toBe(422);
    expect(JSON.stringify(noChannel.body)).toContain('channel');
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config, secret: 'not-json', reason })).status).toBe(422);

    const saved = await api.call('put', '/settings/integrations/external/slack',
      { enabled: true, config, secret: envelope, reason });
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
    const test = await api.call('post', '/settings/integrations/external/slack/test', { reason });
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

    const start = await api.call('post', '/settings/integrations/external/slack/oauth/start', { reason });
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
      const test = await api.call('post', '/settings/integrations/external/slack/test', { reason });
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

      // A queued decision row (as the trigger writes it) drains through dispatch, once.
      await db.query(
        `INSERT INTO slack_messages (direction, channel, entity_type, local_id, event_type, title, text, status, dedup_key)
         VALUES ('outbound', 'C1', 'decision', $1, 'decision_recorded', 'Queued decision', 'Body.', 'queued', $2)`,
        [`dec3-${TAG}`, `decision_recorded:decision:dec3-${TAG}`]);
      const dispatched = await api.call('post', '/settings/integrations/external/slack/dispatch', { reason });
      expect(dispatched.status).toBe(200);
      expect(dispatched.body.messages_sent).toBeGreaterThan(0);
      const row = await db.query(
        `SELECT status FROM slack_messages WHERE dedup_key = $1`, [`decision_recorded:decision:dec3-${TAG}`]);
      expect(row.rows[0].status).toBe('sent');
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
      `SELECT status, event_type FROM slack_messages WHERE event_type = 'decision_recorded' AND text LIKE $1`,
      [`%${TAG}%`]);
    expect(rows.rows.length).toBe(1);
    expect(rows.rows[0].status).toBe('queued');
  });
});
