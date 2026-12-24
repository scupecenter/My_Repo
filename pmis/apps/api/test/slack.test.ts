import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Api, adminApi, externalIntegrationsLock, releaseExternalIntegrationsLock,
  resetExternalIntegrations, startApp, superDb,
} from './helpers';
import { actor } from './wf-helpers';
import { buildUnfurlBlocks, isSlackResponseUrl, parseTaskUrl, verifySlackSignature } from '../src/integrations/slack.service';
import type { TaskSummaryDto } from '../src/documents/task-view.service';

// The services reach Slack through the DNS-pinned outbound transport (pinnedFetch),
// never global fetch, so the fake provider is installed at that transport seam.
// Inactive (handler null) the real transport runs unchanged, including every SSRF
// refusal the other tests rely on.
const fakeSlack = vi.hoisted(() => ({
  handler: null as null | ((url: string, method: string, body: string) => { status: number; body: string }),
}));
vi.mock('../src/integrations/outbound.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/outbound.service')>();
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


/** Contract 0.15.4268 (migration 4268): native Slack app — task unfurl + create-from-message + channel posting. */
let app: NestExpressApplication;
let db: PgClient;
let lock: PgClient;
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
  await resetExternalIntegrations(api, 'native slack test');
}, 600_000);
afterAll(async () => {
  try {
    if (appStarted && dbStarted) {
      const { api } = await adminApi(app, db);
      await resetExternalIntegrations(api, 'native slack test');
    }
  } finally {
    if (appStarted) await app.close();
    if (dbStarted) await db.end();
    if (lockHeld) await releaseExternalIntegrationsLock(lock);
  }
});

const SECRET = 'ft18-test-signing-secret';
const sign = (ts: string, raw: string): string => `v0=${createHmac('sha256', SECRET).update(`v0:${ts}:${raw}`).digest('hex')}`;

const taskDto = (): TaskSummaryDto => ({
  id: '11111111-1111-1111-1111-111111111111', site_id: '22222222-2222-2222-2222-222222222222', site_code: 'S1', region_id: 5,
  task_code: 'T1', name_en: 'Pour concrete', name_ar: null, stage_code: 'ST1', stream_code: null, workflow_version: 1,
  is_milestone_task: false, state: 'open', current_level: 1, levels_required: 1, planned_date: '2026-12-10', actual_date: null,
  sla: { code: null, min_wd: null, max_wd: null, start_event: null, start_date: null, elapsed_wd: null, due_date: '2026-12-12', colour: 'green', rule_id: null, rule_set_version: null },
} as unknown as TaskSummaryDto);

describe('slack request verification', () => {
  it('accepts a fresh valid signature and rejects stale, wrong and tampered ones', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const raw = Buffer.from('{"type":"event_callback"}', 'utf8');
    expect(verifySlackSignature(SECRET, ts, sign(ts, raw.toString('utf8')), raw)).toBe(true);
    expect(verifySlackSignature(SECRET, ts, sign(ts, raw.toString('utf8')), Buffer.from('{"type":"other"}', 'utf8'))).toBe(false);
    expect(verifySlackSignature('other-secret', ts, sign(ts, raw.toString('utf8')), raw)).toBe(false);
    expect(verifySlackSignature(SECRET, String(Math.floor(Date.now() / 1000) - 600), sign(ts, raw.toString('utf8')), raw)).toBe(false);
    expect(verifySlackSignature(SECRET, undefined, sign(ts, raw.toString('utf8')), raw)).toBe(false);
  });

  it('parses task links and builds the unfurl card', () => {
    expect(parseTaskUrl('https://pmis.example/tasks/11111111-1111-1111-1111-111111111111')).toBe('11111111-1111-1111-1111-111111111111');
    expect(parseTaskUrl('https://pmis.example/tasks/11111111-1111-1111-1111-111111111111?x=1')).toBe('11111111-1111-1111-1111-111111111111');
    expect(parseTaskUrl('https://pmis.example/registers/issues/records/11111111-1111-1111-1111-111111111111')).toBeNull();
    expect(parseTaskUrl('not a url')).toBeNull();
    const blocks = buildUnfurlBlocks(taskDto(), 'https://pmis.example');
    const text = JSON.stringify(blocks);
    expect(text).toContain('Pour concrete');
    expect(text).toContain('2026-12-12');
    expect(text).toContain('slack_assign_to_me');
    expect(text).toContain('/tasks/11111111-1111-1111-1111-111111111111');
  });

  it('accepts only a real Slack reply URL', () => {
    expect(isSlackResponseUrl('https://hooks.slack.com/actions/T123/456/abc')).toBe(true);
    expect(isSlackResponseUrl('http://hooks.slack.com/actions/T123/456/abc')).toBe(false);
    expect(isSlackResponseUrl('https://hooks.slack.com.evil.example/actions')).toBe(false);
    expect(isSlackResponseUrl('https://evil.example/hooks.slack.com')).toBe(false);
    expect(isSlackResponseUrl('https://user:pass@hooks.slack.com/actions')).toBe(false);
    expect(isSlackResponseUrl('https://hooks.slack.com:443/actions')).toBe(true);
    expect(isSlackResponseUrl('not a url')).toBe(false);
    expect(isSlackResponseUrl('')).toBe(false);
  });
});

describe('slack endpoints', () => {
  it('answers URL verification, refuses unsigned and unknown-team events, and guards the admin doors', async () => {
    const anon = new Api(app);
    expect((await anon.raw('get', '/settings/integrations/slack')).status).toBe(401);
    const challenge = await anon.call('post', '/integrations/slack/events', { type: 'url_verification', team_id: 'T-NONE', challenge: 'abc123' });
    expect(challenge.status).toBe(401);
    const unknown = await anon.call('post', '/integrations/slack/events', { type: 'event_callback', team_id: 'T-NONE', event: { type: 'link_shared' } });
    expect(unknown.status).toBe(401);

    // a registered workspace: a bad signature is refused, a good one is accepted (unlinked user unfurls nothing)
    const { api } = await adminApi(app, db);
    const cols = await db.query(
      `SELECT register_key, code FROM register_fields WHERE field_type IN ('text', 'long_text') AND NOT required AND NOT derived ORDER BY register_key, code LIMIT 4`,
    );
    const byKey = new Map<string, string[]>();
    for (const row of cols.rows as { register_key: string; code: string }[]) {
      const list = byKey.get(row.register_key) ?? [];
      list.push(row.code);
      byKey.set(row.register_key, list);
    }
    let registerKey = '';
    let title = '';
    let bodyCol = '';
    for (const [key, codes] of byKey) if (codes.length >= 2) { registerKey = key; title = codes[0]!; bodyCol = codes[1]!; break; }
    expect(registerKey).not.toBe('');
    const bad = await api.call('post', '/settings/integrations/slack', {
      team_id: 'T-FT18', team_name: 'FT-18 test', bot_token: 'xoxb-test', signing_secret: SECRET,
      default_register_key: registerKey, title_column: title, body_column: bodyCol, enabled: true, reason: 'test workspace',
    });
    expect(bad.status).toBe(200);
    const list = await api.call('get', '/settings/integrations/slack');
    expect(JSON.stringify(list.body)).not.toContain('xoxb-test');
    expect(JSON.stringify(list.body)).not.toContain(SECRET);

    const ts = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify({ type: 'event_callback', team_id: 'T-FT18', event: { type: 'link_shared', channel: 'C1', message_ts: '1.2', user: 'U-NONE', links: [{ url: 'https://pmis.example/tasks/11111111-1111-1111-1111-111111111111' }] } });
    const badSig = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', 'v0=bad').set('X-Slack-Request-Timestamp', ts).send(payload);
    expect(badSig.status).toBe(401);
    const good = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', sign(ts, payload)).set('X-Slack-Request-Timestamp', ts).send(payload);
    expect(good.status).toBe(200);
    expect(good.body.unfurled).toBe(0);
    const verifyPayload = JSON.stringify({ type: 'url_verification', team_id: 'T-FT18', challenge: 'abc123' });
    const verified = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', sign(ts, verifyPayload)).set('X-Slack-Request-Timestamp', ts).send(verifyPayload);
    expect(verified.status).toBe(200);
    expect(verified.body.challenge).toBe('abc123');
  });

  it('slash commands on the native workspace: signed help/status, unlinked create refused, bad signature 401', async () => {
    const anon = new Api(app);
    const command = (text: string, secret: string = SECRET) => {
      const raw = new URLSearchParams({
        command: '/epm', text, user_id: 'U-NONE', channel_id: 'C1', team_id: 'T-FT18',
        trigger_id: `trig-native-${text}`, response_url: 'https://hooks.slack.com/commands/T-FT18/1/x',
      }).toString();
      const ts = String(Math.floor(Date.now() / 1000));
      const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex')}`;
      return anon.raw('post', '/integrations/slack/commands')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('X-Slack-Signature', sig).set('X-Slack-Request-Timestamp', ts).send(raw);
    };
    expect((await command('help', 'wrong-secret')).status).toBe(401);
    const help = await command('help');
    expect(help.status).toBe(200);
    expect(help.body.response_type).toBe('ephemeral');
    expect(help.body.text).toContain('create <title>');
    const status = await command('status');
    expect(status.body.text).toContain('is enabled');
    const create = await command('create Fix the pump');
    expect(create.body.text).toContain('not linked');
    const unknown = await command('frobnicate');
    expect(unknown.body.text).toContain('Unknown subcommand');
  });
});

describe('slack token verify/rotate/revoke', () => {
  // The Slack Web API is stubbed: no live Slack in CI. `mode` picks the stub's answer.
  let mode: 'ok' | 'bad' | 'throw' = 'ok';
  let lastMethod = '';
  afterEach(() => { fakeSlack.handler = null; mode = 'ok'; });
  const stubSlack = () => {
    fakeSlack.handler = (url) => {
      lastMethod = url.split('/').pop() ?? '';
      if (mode === 'throw') throw new Error('slack unreachable');
      const body = lastMethod === 'auth.test'
        ? (mode === 'bad' ? { ok: false, error: 'invalid_auth' } : { ok: true, team: 'FT-18 test', user: 'bot-user', team_id: 'T-FT18B' })
        : { ok: true };
      return { status: 200, body: JSON.stringify(body) };
    };
  };

  it('verifies, rotates (verify-before-persist) and revokes a workspace token', async () => {
    const { api } = await adminApi(app, db);
    const cols = await db.query(
      `SELECT register_key, code FROM register_fields WHERE field_type IN ('text', 'long_text') AND NOT required AND NOT derived ORDER BY register_key, code LIMIT 4`,
    );
    const byKey = new Map<string, string[]>();
    for (const row of cols.rows as { register_key: string; code: string }[]) {
      const list = byKey.get(row.register_key) ?? [];
      list.push(row.code);
      byKey.set(row.register_key, list);
    }
    let registerKey = '';
    let title = '';
    let bodyCol = '';
    for (const [key, codes] of byKey) if (codes.length >= 2) { registerKey = key; title = codes[0]!; bodyCol = codes[1]!; break; }
    expect(registerKey).not.toBe('');

    const created = await api.call('post', '/settings/integrations/slack', {
      team_id: 'T-FT18B', team_name: 'FT-18 token test', bot_token: 'xoxb-test2', signing_secret: SECRET,
      default_register_key: registerKey, title_column: title, body_column: bodyCol, enabled: true, reason: 'token test workspace',
    });
    expect(created.status).toBe(200);
    const wsId = String((created.body as { id: string }).id);
    const listOf = async () => {
      const list = await api.call('get', '/settings/integrations/slack');
      expect(list.status).toBe(200);
      const items = (list.body as { items: Record<string, unknown>[] }).items;
      return items.find((w) => w.team_id === 'T-FT18B') as Record<string, unknown>;
    };
    const row0 = await listOf();
    expect(row0.has_bot_token).toBe(true);
    expect(row0.has_signing_secret).toBe(true);
    expect(row0.token_verified_at).toBeNull();
    expect(row0.token_hint).toBe('est2');
    expect(JSON.stringify(row0)).not.toContain('xoxb-test2');
    expect(JSON.stringify(row0)).not.toContain(SECRET);

    // a failed auth.test is an error and leaves token_verified_at untouched
    stubSlack(); mode = 'bad';
    const badVerify = await api.call('post', `/settings/integrations/slack/${wsId}/verification`, {});
    expect(badVerify.status).toBe(500);
    expect((await listOf()).token_verified_at).toBeNull();

    // a good auth.test stamps the verification
    stubSlack(); mode = 'ok';
    const verified = await api.call('post', `/settings/integrations/slack/${wsId}/verification`, {});
    expect(verified.status).toBe(200);
    expect(verified.body.verified).toBe(true);
    expect(verified.body.team).toBe('FT-18 test');
    expect((verified.body as { token_verified_at: string }).token_verified_at).not.toBeNull();
    expect((await listOf()).token_verified_at).not.toBeNull();

    // rotate: the new token is verified then stored, and the hint follows it
    stubSlack(); mode = 'ok';
    const rotated = await api.call('post', `/settings/integrations/slack/${wsId}/rotation`, { bot_token: 'xoxb-newtok9', reason: 'rotation test' });
    expect(rotated.status).toBe(200);
    expect(rotated.body.verified).toBe(true);
    expect((await listOf()).token_hint).toBe('tok9');

    // rotate with a bad new token leaves the stored token (and its hint) in place
    stubSlack(); mode = 'bad';
    const badRotate = await api.call('post', `/settings/integrations/slack/${wsId}/rotation`, { bot_token: 'xoxb-badtoken', reason: 'bad rotation' });
    expect(badRotate.status).toBe(500);
    expect((await listOf()).token_hint).toBe('tok9');

    // revoke: Slack auth.revoke is called, the tokens are cleared and the workspace is disabled
    stubSlack(); mode = 'ok'; lastMethod = '';
    const revoked = await api.call('post', `/settings/integrations/slack/${wsId}/revocation`, { reason: 'revoke test' });
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked_at_slack).toBe(true);
    expect(revoked.body.revoked_locally).toBe(true);
    expect(revoked.body.enabled).toBe(false);
    expect(lastMethod).toBe('auth.revoke');
    const rowAfter = await listOf();
    expect(rowAfter.has_bot_token).toBe(false);
    expect(rowAfter.has_signing_secret).toBe(false);
    expect(rowAfter.token_hint).toBe('');
    expect(rowAfter.token_verified_at).toBeNull();
    expect(rowAfter.enabled).toBe(false);

    // a later signed event for the revoked team is refused
    const ts = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify({ type: 'event_callback', team_id: 'T-FT18B', event: { type: 'link_shared', channel: 'C1', message_ts: '1.2', user: 'U-NONE', links: [] } });
    const anon = new Api(app);
    const refused = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', sign(ts, payload)).set('X-Slack-Request-Timestamp', ts).send(payload);
    expect(refused.status).toBe(401);

    // revoke when Slack is unreachable still clears locally
    const created2 = await api.call('post', '/settings/integrations/slack', {
      team_id: 'T-FT18C', team_name: 'FT-18 revoke test', bot_token: 'xoxb-test3', signing_secret: SECRET,
      default_register_key: registerKey, title_column: title, body_column: bodyCol, enabled: true, reason: 'revoke test 2',
    });
    expect(created2.status).toBe(200);
    const wsId2 = String((created2.body as { id: string }).id);
    stubSlack(); mode = 'throw';
    const revoked2 = await api.call('post', `/settings/integrations/slack/${wsId2}/revocation`, { reason: 'slack down' });
    expect(revoked2.status).toBe(200);
    expect(revoked2.body.revoked_at_slack).toBe(false);
    expect(revoked2.body.revoked_locally).toBe(true);
    const list2 = await api.call('get', '/settings/integrations/slack');
    const row2 = (list2.body as { items: Record<string, unknown>[] }).items.find((w) => w.team_id === 'T-FT18C') as Record<string, unknown>;
    expect(row2.has_bot_token).toBe(false);
    expect(row2.enabled).toBe(false);
  });

  it('refuses every Slack admin door, verify and revoke included, to a user who is not a settings admin, and leaves the token untouched', async () => {
    const { api } = await adminApi(app, db);
    const cols = await db.query(
      `SELECT register_key, code FROM register_fields WHERE field_type IN ('text', 'long_text') AND NOT required AND NOT derived ORDER BY register_key, code LIMIT 4`,
    );
    const byKey = new Map<string, string[]>();
    for (const row of cols.rows as { register_key: string; code: string }[]) {
      const list = byKey.get(row.register_key) ?? [];
      list.push(row.code);
      byKey.set(row.register_key, list);
    }
    let registerKey = '';
    let title = '';
    let bodyCol = '';
    for (const [key, codes] of byKey) if (codes.length >= 2) { registerKey = key; title = codes[0]!; bodyCol = codes[1]!; break; }
    expect(registerKey).not.toBe('');
    const created = await api.call('post', '/settings/integrations/slack', {
      team_id: 'T-FT18D', team_name: 'FT-18 admin-door test', bot_token: 'xoxb-test4', signing_secret: SECRET,
      default_register_key: registerKey, title_column: title, body_column: bodyCol, enabled: true, reason: 'admin door test workspace',
    });
    expect(created.status).toBe(200);
    const wsId = String((created.body as { id: string }).id);

    const plain = await actor(app, db, { level: 'view' });
    const base = '/settings/integrations/slack';
    const doors: ['get' | 'post' | 'put', string, unknown][] = [
      ['get', base, undefined],
      ['post', base, { team_id: 'T-FT18E' }],
      ['put', `${base}/${wsId}`, { team_name: 'renamed' }],
      ['post', `${base}/${wsId}/verification`, {}],
      ['post', `${base}/${wsId}/rotation`, { bot_token: 'xoxb-new', reason: 'x' }],
      ['post', `${base}/${wsId}/revocation`, { reason: 'x' }],
      ['post', `${base}/${wsId}/removal`, { reason: 'x' }],
      ['post', `${base}/${wsId}/link-user`, {}],
      ['post', `${base}/T-FT18D/post`, { channel: 'C1', text: 'hi' }],
    ];
    for (const [method, path, body] of doors) {
      const res = await (body === undefined ? plain.api.call(method, path) : plain.api.call(method, path, body));
      expect(res.status, `${method} ${path}`).toBe(403);
    }

    // nothing changed: the workspace is still enabled and its bot token is still stored
    const after = await api.call('get', base);
    const row = (after.body as { items: Record<string, unknown>[] }).items.find((w) => w.team_id === 'T-FT18D') as Record<string, unknown>;
    expect(row.has_bot_token).toBe(true);
    expect(row.enabled).toBe(true);
    expect(row.token_hint).toBe('est4');
  });
});
