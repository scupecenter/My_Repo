import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, type Api } from './helpers';
import { makeVault } from '../src/integrations/framework/secret-vault';
import { authorizeUrl, exchangeCode, hashState, newPkce, newState, OAuthError, refreshTokens, tokenExpired } from '../src/integrations/framework/oauth';
import { runConnectionTest } from '../src/integrations/framework/connection-test';
import { previewFieldMap } from '../src/integrations/framework/integration-framework.service';
import {
  applyTemplateDefaults, CONNECTOR_TEMPLATES, evaluateActivation, webhookRenewalDue,
} from '../src/integrations/framework/activation';
import { ExternalIntegrationsService } from '../src/integrations/external-integrations.service';
import { signInbound, timestampFresh, verifyInbound } from '../src/integrations/inbound.signing';

/** 9991 generic Connect framework: vault+rotation, OAuth2+PKCE, connection test, admin activation only. */
const key = (hex: string) => Buffer.from(hex.repeat(32), 'hex');
const ring = (activeId: string) => ({ activeId, keys: new Map([['k1', key('aa')], ['k2', key('bb')]]) });
const reason = 'integration framework test';

describe('secret vault with rotation (9991)', () => {
  it('encrypts under the active key, decrypts with the ring, never leaks plaintext', () => {
    const v = makeVault(ring('k2'));
    const enc = v.encrypt('slack-main', 'super-secret-value');
    expect(enc.startsWith('v2:k2:v1:')).toBe(true);
    expect(enc).not.toContain('super-secret-value');
    expect(v.decrypt('slack-main', enc)).toBe('super-secret-value');
    expect(v.needsRotation(enc)).toBe(false);
  });

  it('rotates an old-key envelope to the active key without re-entry', () => {
    const old = makeVault(ring('k1')).encrypt('teams-main', 'old-secret');
    const v = makeVault(ring('k2'));
    expect(v.needsRotation(old)).toBe(true);
    const rotated = v.rotate('teams-main', old);
    expect(rotated.startsWith('v2:k2:')).toBe(true);
    expect(v.decrypt('teams-main', rotated)).toBe('old-secret');
  });

  it('negatives: wrong connection, unknown key id and tampering all fail', () => {
    const v = makeVault(ring('k2'));
    const enc = v.encrypt('slack-main', 'x-secret');
    expect(() => v.decrypt('teams-main', enc)).toThrow();
    expect(() => v.decrypt('slack-main', enc.replace('v2:k2:', 'v2:k9:'))).toThrow();
    expect(() => v.decrypt('slack-main', enc.slice(0, -10) + (enc.at(-10) === 'A' ? 'B' : 'A') + enc.slice(-9))).toThrow();
    expect(() => v.decrypt('slack-main', 'plain-text')).toThrow();
  });
});

describe('generic connector field-map preview (PLAN14-12)', () => {
  const map = [
    { source: 'ItemNumber', target: 'item_code', required: true },
    { source: 'ItemDescription', target: 'name', required: true },
    { source: 'UOM', target: 'unit', required: false },
  ];
  it('maps rows, rejects foreign fields and missing required, writes nothing', () => {
    const r = previewFieldMap(map, [
      { ItemNumber: 'A-1', ItemDescription: 'Antenna', UOM: 'pc' },
      { ItemNumber: 'A-2', ItemDescription: 'Cable', Foreign: 'x' },
      { ItemDescription: 'No code' },
    ]);
    expect(r.previewed).toBe(1);
    expect(r.rejected).toBe(2);
    expect(r.items[0]).toMatchObject({ status: 'previewed', values: { item_code: 'A-1', name: 'Antenna', unit: 'pc' } });
    expect(r.items[1]?.error).toContain('Foreign');
    expect(r.items[2]?.error).toContain('ItemNumber');
  });
  it('a duplicate source or target refuses the whole preview', () => {
    expect(() => previewFieldMap([...map, { source: 'Other', target: 'name', required: false }], [])).toThrow();
    expect(() => previewFieldMap([...map, { source: 'UOM', target: 'other', required: false }], [])).toThrow();
  });
  it('refuses prototype-chain field names and never pollutes Object.prototype', () => {
    for (const bad of ['__proto__', 'constructor', 'prototype']) {
      expect(() => previewFieldMap([{ source: 'X', target: bad, required: false }], [{ X: { polluted: true } }])).toThrow();
      expect(() => previewFieldMap([{ source: bad, target: 'x', required: false }], [])).toThrow();
    }
    const r = previewFieldMap(map, [JSON.parse('{"ItemNumber":"A-9","ItemDescription":"Dish","__proto__":{"polluted":true}}') as Record<string, unknown>]);
    expect(r.rejected).toBe(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('polluted');
  });
});

describe('generic OAuth2 + PKCE (9991)', () => {
  const cfg = {
    authorizeUrl: 'https://provider.example/oauth/authorize', tokenUrl: 'https://provider.example/oauth/token',
    clientId: 'client-1', scopes: ['chat:write', 'channels:read'], redirectUri: 'https://app.example/integrations/oauth/callback',
  };
  const fetchReturning = (status: number, body: unknown) => async () => ({ status, text: async () => JSON.stringify(body) });

  it('builds an authorize URL with state and S256 challenge; state hash is stable', () => {
    const { verifier, challenge } = newPkce();
    const { state, stateHash } = newState();
    expect(verifier.length).toBeGreaterThan(40);
    expect(hashState(state)).toBe(stateHash);
    const u = new URL(authorizeUrl(cfg, state, challenge));
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('state')).toBe(state);
    expect(u.searchParams.get('scope')).toBe('chat:write channels:read');
  });

  it('exchanges a code and refreshes; expiry is detected inside the skew window', async () => {
    const ok = fetchReturning(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, scope: 'chat:write' });
    const tokens = await exchangeCode(cfg, 'client-secret', 'code-1', 'verifier', ok as never);
    expect(tokens.accessToken).toBe('at-1');
    expect(tokens.expiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(tokenExpired(tokens.expiresAt)).toBe(false);
    expect(tokenExpired(new Date(Date.now() - 1000))).toBe(true);
    const refreshed = await refreshTokens(cfg, 'client-secret', 'rt-1', ok as never);
    expect(refreshed.accessToken).toBe('at-1');
  });

  it('negatives: invalid_grant, invalid_client and unreachable are classified, secrets never echoed', async () => {
    await expect(exchangeCode(cfg, 'client-secret', 'bad', 'v', fetchReturning(400, { error: 'invalid_grant' }) as never))
      .rejects.toMatchObject({ failure: 'invalid_grant' });
    await expect(refreshTokens(cfg, 'wrong-secret', 'rt', fetchReturning(401, { error: 'invalid_client' }) as never))
      .rejects.toMatchObject({ failure: 'invalid_client' });
    const down = async () => { throw new Error('ECONNREFUSED client-secret'); };
    const err = await exchangeCode(cfg, 'client-secret', 'c', 'v', down as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OAuthError);
    expect((err as Error).message).not.toContain('client-secret');
  });
});

describe('generic connection test (9991)', () => {
  const base = { baseUrl: 'https://provider.example', testPath: '/me', authType: 'api_key' as const, credential: 'secret-1' };
  const fetchStatus = (status: number) => async () => ({ status });

  it('ok when the provider accepts the credential; result carries no secret', async () => {
    const r = await runConnectionTest(base, { fetchFn: fetchStatus(200) as never });
    expect(r.status).toBe('ok');
    expect(JSON.stringify(r)).not.toContain('secret-1');
  });

  it('negatives: wrong secret, expired token, unreachable, not configured, non-https', async () => {
    expect((await runConnectionTest(base, { fetchFn: fetchStatus(401) as never })).status).toBe('auth_failed');
    expect((await runConnectionTest({ ...base, authType: 'oauth2' }, { fetchFn: fetchStatus(401) as never })).status).toBe('expired');
    expect((await runConnectionTest({ ...base, authType: 'oauth2', credentialExpiresAt: new Date(Date.now() - 1000) },
      { fetchFn: fetchStatus(200) as never })).status).toBe('expired');
    const down = async () => { throw new Error('timeout'); };
    expect((await runConnectionTest(base, { fetchFn: down as never })).status).toBe('unreachable');
    expect((await runConnectionTest({ ...base, credential: null })).status).toBe('not_configured');
    expect((await runConnectionTest({ ...base, baseUrl: 'http://provider.example' })).status).toBe('not_configured');
    expect((await runConnectionTest(base, { fetchFn: fetchStatus(500) as never })).status).toBe('provider_error');
  });

  it('pinned by default: a private provider address is refused before any credential is sent', async () => {
    const r = await runConnectionTest({ ...base, baseUrl: 'https://127.0.0.1' });
    expect(r.status).toBe('unreachable');
    expect(JSON.stringify(r)).not.toContain('secret-1');
    await expect(exchangeCode({ authorizeUrl: 'https://provider.example/a', tokenUrl: 'https://127.0.0.1/token', clientId: 'c1', scopes: [], redirectUri: 'https://app.example/cb' }, 'client-secret', 'c', 'v'))
      .rejects.toMatchObject({ failure: 'unreachable' });
    await expect(refreshTokens({ authorizeUrl: 'https://provider.example/a', tokenUrl: 'https://169.254.169.254/token', clientId: 'c1', scopes: [], redirectUri: 'https://app.example/cb' }, 'client-secret', 'rt'))
      .rejects.toMatchObject({ failure: 'unreachable' });
  });
});

describe('unified connector activation framework (points 11-12)', () => {
  const now = new Date('2026-12-22T12:00:00.000Z');
  const teams = {
    key: 'teams-main', provider: 'microsoft-teams', enabled: true, auth_type: 'oauth2',
    config: {
      template: 'microsoft-teams', hosting_mode: 'cloud', smoke_gate: 'enforce',
      base_url: 'https://graph.microsoft.com', test_path: '/v1.0/me',
      tenant_id: 'tenant-1', client_id: 'client-1', cloud_type: 'global',
      scopes: ['Calendars.ReadWrite', 'OnlineMeetings.ReadWrite', 'ChannelMessage.Send'],
      webhook: { callback_url: 'https://app.example/webhooks/teams', subscription_id: 'sub-1', expires_at: '2027-01-25T12:00:00.000Z' },
    },
    has_secret: true, oauth_connected: true,
    oauth_expires_at: '2027-01-22T12:00:00.000Z',
    oauth_scope: 'Calendars.ReadWrite OnlineMeetings.ReadWrite ChannelMessage.Send',
    last_test_status: 'ok', last_test_at: '2026-12-22T11:00:00.000Z', last_test_detail: null,
  };

  it('ships one template for each of the fourteen connectors with hosting modes and provider probes', () => {
    expect(CONNECTOR_TEMPLATES).toHaveLength(16);
    expect(CONNECTOR_TEMPLATES.map((t) => t.id)).toEqual([
      'microsoft-teams', 'zoom', 'google-meet', 'connect', 'livekit', 'e2e-encryption',
      'ai-assistant', 'ai-providers', 'voice-translation', 'sharepoint-onedrive',
      'push-notifications', 'smtp-email', 'calendar-sync', 'servicenow', 'zendesk', 'background-jobs',
    ]);
    for (const t of CONNECTOR_TEMPLATES) {
      expect(t.hostingModes.length).toBeGreaterThan(0);
      expect(t.testPath.startsWith('/')).toBe(true);
    }
    const filled = applyTemplateDefaults({ template: 'zoom', account_id: 'acc-1', client_id: 'c-1' });
    expect(filled).toMatchObject({
      hosting_mode: 'cloud', smoke_gate: 'enforce',
      base_url: 'https://api.zoom.us', test_path: '/v2/users/me',
    });
    expect(filled.scopes).toContain('meeting:write');
    // Admin values are never overwritten by template defaults.
    expect(applyTemplateDefaults({ template: 'zoom', base_url: 'https://zoom.example' }).base_url)
      .toBe('https://zoom.example');
  });

  it('smoke gate passes a healthy connector and reports healthy with no expiry alerts', () => {
    const v = evaluateActivation(teams, now);
    expect(v.smoke.passed).toBe(true);
    expect(v.scopes.missing).toEqual([]);
    expect(v.expiry_alerts).toEqual([]);
    expect(v.webhook.renewal_due).toBe(false);
    expect(v.health.status).toBe('healthy');
  });

  it('smoke gate fails on missing scopes, a failed test, expired secrets and an open circuit', () => {
    const v = evaluateActivation({
      ...teams,
      oauth_scope: 'Calendars.ReadWrite',
      last_test_status: 'auth_failed', last_test_detail: 'The provider rejected the stored secret.',
      config: { ...teams.config, secret_expires_at: '2026-12-01T00:00:00.000Z' },
      circuit: { state: 'open', consecutive_failures: 5, last_error: 'provider down' },
    }, now);
    expect(v.smoke.passed).toBe(false);
    expect(v.scopes.missing).toEqual(['OnlineMeetings.ReadWrite', 'ChannelMessage.Send']);
    expect(v.expiry_alerts).toContainEqual(expect.objectContaining({ field: 'secret_expires_at', level: 'expired' }));
    expect(v.health.status).toBe('unhealthy');
    expect(v.health.last_error).toContain('rejected');
    const failed = v.smoke.checks.filter((c) => c.status === 'fail').map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['connection_test', 'scopes', 'expiry', 'circuit']));
  });

  it('warns before keys and subscriptions expire and plans automatic webhook renewal', () => {
    const cfg = {
      ...teams.config,
      subscription_expires_at: '2027-01-05T12:00:00.000Z',
      webhook: { callback_url: 'https://app.example/webhooks/teams', subscription_id: 'sub-1', expires_at: '2026-12-22T18:00:00.000Z' },
    };
    const v = evaluateActivation({ ...teams, config: cfg }, now);
    expect(v.expiry_alerts).toContainEqual(
      expect.objectContaining({ field: 'subscription_expires_at', level: 'warning', days_left: 14 }));
    expect(v.webhook.renewal_due).toBe(true);
    expect(webhookRenewalDue(cfg, null, now)).toBe(true);
    expect(webhookRenewalDue({ webhook: { callback_url: 'https://app.example/hook' } }, null, now)).toBe(true);
    expect(webhookRenewalDue({}, null, now)).toBe(false);
    expect(v.health.status).toBe('degraded');
  });

  it('embedded connectors need no address or secret; OAuth ready-to-connect only warns', () => {
    const embedded = evaluateActivation({
      key: 'connect-main', provider: 'connect', enabled: true, auth_type: 'none',
      config: { template: 'connect', hosting_mode: 'embedded', smoke_gate: 'enforce' },
      has_secret: false, oauth_connected: false,
      last_test_status: 'ok', last_test_at: '2026-12-22T11:30:00.000Z',
    }, now);
    expect(embedded.smoke.passed).toBe(true);
    expect(embedded.health.status).toBe('healthy');
    const pending = evaluateActivation({
      ...teams, enabled: false, oauth_connected: false, oauth_scope: null,
      last_test_status: null, last_test_at: null,
    }, now);
    expect(pending.smoke.passed).toBe(true);
    expect(pending.smoke.checks.find((c) => c.id === 'credential')?.status).toBe('warn');
    expect(pending.health.status).toBe('disabled');
  });
});

describe('release publishing on released (activation card 11)', () => {
  // The card itself (base_url/test_path/push_path/notify_on, sealed secret,
  // test, disable, clear, delete) is proven against the database in the
  // adoption test below. Here the activated setting is stubbed in, the save
  // door is counted, and the pinned transport seam is stubbed, so the
  // publish firing and its fail-closed behaviour are proven without
  // touching the shared release setting other parallel suites release
  // through. 8.8.8.8 is a literal public address, so the real
  // resolve-and-validate step passes with no DNS and the stubbed
  // transport means nothing actually leaves; a private address is
  // refused by that same real step before the transport is reached.
  const SECRET = 'release-publish-secret-0123456789';

  type Setting = { enabled: boolean; config: Record<string, unknown>; secret: string | null };
  const armed: Setting = {
    enabled: true, secret: SECRET,
    config: {
      base_url: 'https://8.8.8.8', test_path: '/health', push_path: '/publish',
      notify_on: ['release_published'], system_name: 'Release hub',
    },
  };
  const released = {
    name: 'Wave publish', version_label: 'v-publish', status: 'released',
    target_date: '2027-01-31', notes: 'notes', reason,
  };

  type TransportCall = { url: string; addresses: { address: string }[]; secret: string; body: string };
  function service(setting: Setting, impl: () => Promise<number> = async () => 200) {
    const svc = new ExternalIntegrationsService({} as never, {} as never, {} as never, {} as never);
    const saves: unknown[] = [];
    const calls: TransportCall[] = [];
    const priv = svc as unknown as {
      setting: (kind: string) => Promise<Setting>;
      door: (sql: unknown) => Promise<Record<string, unknown>>;
      releaseTransport: (target: { url: URL; addresses: { address: string }[] }, secret: string, body: string) => Promise<number>;
    };
    priv.setting = async (kind) => { expect(kind).toBe('release'); return setting; };
    priv.door = async (sql) => { saves.push(sql); return { saved: true }; };
    priv.releaseTransport = async (target, secret, body) => {
      calls.push({ url: target.url.toString(), addresses: target.addresses, secret, body });
      return impl();
    };
    return { svc, saves, calls };
  }

  const statusOf = (err: unknown) => (err as { getStatus: () => number }).getStatus();
  const optsOf = (err: unknown) => JSON.stringify((err as { opts: unknown }).opts);

  it('released publishes to base_url + push_path with the sealed secret as bearer, then saves', async () => {
    const { svc, saves, calls } = service(armed);
    await expect(svc.createRelease(released)).resolves.toEqual({ saved: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://8.8.8.8/publish');
    // Pinned: the transport receives only the validated public addresses.
    expect(calls[0]!.addresses).toEqual([{ address: '8.8.8.8', family: 4 }]);
    expect(calls[0]!.secret).toBe(SECRET);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({
      event_type: 'release_published', id: null, name: 'Wave publish',
      version_label: 'v-publish', status: 'released', system_name: 'Release hub',
    });
    expect(saves).toHaveLength(1);
    // Updating an existing release to released publishes the same way, with its id.
    const id = '11111111-1111-4111-8111-111111111111';
    await svc.updateRelease(id, released);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(calls[1]!.body)).toMatchObject({ id, event_type: 'release_published' });
    expect(saves).toHaveLength(2);
  });

  it('fail-closed: provider refusal or unreachable keeps the release unsaved and leaks no secret', async () => {
    const impls: (() => Promise<number>)[] = [
      async () => 500,
      async () => 302,
      async () => { throw new Error(`connect failed ${SECRET}`); },
    ];
    for (const impl of impls) {
      const { svc, saves, calls } = service(armed, impl);
      const err = await svc.createRelease(released).catch((e: unknown) => e);
      expect(statusOf(err)).toBe(422);
      expect(optsOf(err)).not.toContain(SECRET);
      expect(calls).toHaveLength(1);
      expect(saves).toHaveLength(0);
    }
  });

  it('fail-closed before any call: private provider address and half-entered card are refused, nothing saved', async () => {
    for (const baseUrl of ['https://127.0.0.1', 'https://169.254.169.254']) {
      const privateAddr = service({ ...armed, config: { ...armed.config, base_url: baseUrl } });
      const err = await privateAddr.svc.createRelease(released).catch((e: unknown) => e);
      expect(statusOf(err)).toBe(422);
      expect(optsOf(err)).toContain('refused');
      expect(optsOf(err)).not.toContain(SECRET);
      // Refused at resolve-and-validate: the secret never reaches a transport.
      expect(privateAddr.calls).toHaveLength(0);
      expect(privateAddr.saves).toHaveLength(0);
    }

    const halfEntered = service({ ...armed, secret: null });
    const err2 = await halfEntered.svc.createRelease(released).catch((e: unknown) => e);
    expect(statusOf(err2)).toBe(403);
    expect(halfEntered.calls).toHaveLength(0);
    expect(halfEntered.saves).toHaveLength(0);
  });

  it('no external call when internal-only: default card, disabled card, notify_on without release_published, or not released', async () => {
    // Enabled by default with nothing entered yet: the internal register still releases.
    const internal = service({ enabled: true, config: {}, secret: null });
    await expect(internal.svc.createRelease(released)).resolves.toEqual({ saved: true });
    const disabled = service({ ...armed, enabled: false });
    await disabled.svc.createRelease(released);
    const muted = service({ ...armed, config: { ...armed.config, notify_on: ['task_created'] } });
    await muted.svc.createRelease(released);
    const planned = service(armed);
    await planned.svc.createRelease({ ...released, status: 'planned' });
    for (const s of [internal, disabled, muted, planned]) expect(s.calls).toHaveLength(0);
    expect(internal.saves).toHaveLength(1);
    expect(disabled.saves).toHaveLength(1);
    expect(muted.saves).toHaveLength(1);
    expect(planned.saves).toHaveLength(1);
  });
});

describe('integration framework doors (9991, database)', () => {
  let app: NestExpressApplication;
  let db: Pg;
  beforeAll(async () => { app = await startApp(); db = await superDb(); });
  afterAll(async () => { await app.close(); await db.end(); });
  const KEY = `fw-${Date.now()}`;

  async function viewer(): Promise<Api> {
    const u = await makeUser(db, { assigned: false });
    await grantProfile(db, u.id, [['sites', 'view']]);
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    return loggedIn(app, u);
  }

  it('admin data + activation only: off by default, secret required to enable, secret never returned, viewer refused', async () => {
    const { api } = await adminApi(app, db);
    const noSecret = await api.call('put', '/settings/integrations/connections', {
      key: KEY, provider: 'generic', display_name: 'Framework test', enabled: true, auth_type: 'api_key',
      config: { base_url: 'https://provider.example', test_path: '/me' }, reason,
    });
    expect(noSecret.status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: KEY, provider: 'generic', display_name: 'Framework test', enabled: true, auth_type: 'api_key',
      config: { base_url: 'https://provider.example', test_path: '/me' }, secret: 'framework-secret-0123456789', reason,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(saved.body.secret_key_id).toBeTruthy();
    expect(JSON.stringify(saved.body)).not.toContain('framework-secret');
    const row = await db.query('SELECT secret_enc FROM intfw_connections WHERE key = $1', [KEY]);
    expect(row.rows[0].secret_enc).toMatch(/^v2:/);
    expect(row.rows[0].secret_enc).not.toContain('framework-secret');
    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/connections')).status).toBe(403);
    expect((await v.call('post', `/settings/integrations/connections/${KEY}/test`, { reason })).status).toBe(403);
  });

  it('connection test records the outcome and the trigger writes an event', async () => {
    const { api } = await adminApi(app, db);
    const tested = await api.call('post', `/settings/integrations/connections/${KEY}/test`, { reason });
    expect(tested.status).toBe(200);
    expect(['ok', 'auth_failed', 'expired', 'unreachable', 'provider_error']).toContain(tested.body.status);
    expect(JSON.stringify(tested.body)).not.toContain('framework-secret');
    const events = await api.call('get', `/settings/integrations/connections/${KEY}/events`);
    expect(events.status).toBe(200);
    expect((events.body.items as { event_type: string }[]).map((e) => e.event_type)).toContain('connection_tested');
  });

  it('PLAN14-10: a failed connection test never shows enabled until the config or secret changes', async () => {
    const { api } = await adminApi(app, db);
    const body = {
      key: KEY, provider: 'generic', display_name: 'Framework test', enabled: true, auth_type: 'api_key',
      config: { base_url: 'https://provider.example', test_path: '/me' }, reason,
    };
    // The previous case tested this connection against an unreachable provider.
    const row = await db.query('SELECT last_test_status FROM intfw_connections WHERE key = $1', [KEY]);
    expect(row.rows[0].last_test_status).not.toBe('ok');
    expect((await api.call('put', '/settings/integrations/connections', body)).status).toBe(422);
    // A new secret is a fix the admin may enable on; the sealed value is never returned.
    const fixed = await api.call('put', '/settings/integrations/connections',
      { ...body, secret: 'framework-secret-9876543210' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.enabled).toBe(true);
    expect(JSON.stringify(fixed.body)).not.toContain('framework-secret-9876543210');
  });

  it('rotation rewraps under the active key and audits without secret material', async () => {
    const { api } = await adminApi(app, db);
    const before = await db.query('SELECT secret_enc, secret_rotated_at FROM intfw_connections WHERE key = $1', [KEY]);
    const rotated = await api.call('post', `/settings/integrations/connections/${KEY}/rotate-secret`, { reason });
    expect(rotated.status).toBe(200);
    expect(rotated.body.secret_rotated_at).toBeTruthy();
    const after = await db.query('SELECT secret_enc FROM intfw_connections WHERE key = $1', [KEY]);
    expect(after.rows[0].secret_enc).toMatch(/^v2:/);
    expect(after.rows[0].secret_enc).not.toBe(before.rows[0].secret_enc);
    const audit = await db.query(
      "SELECT after::text AS a FROM audit_log WHERE action = 'intfw_secret_rotated' AND entity_id = $1", [KEY]);
    expect(audit.rows.length).toBeGreaterThan(0);
    expect(audit.rows[0].a).not.toContain('framework-secret');
  });

  it('OAuth start returns an authorize URL; callback with wrong/expired state is refused', async () => {
    const { api } = await adminApi(app, db);
    const okey = `${KEY}-oauth`;
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: okey, provider: 'generic', display_name: 'Framework OAuth', enabled: true, auth_type: 'oauth2',
      config: {
        base_url: 'https://provider.example', test_path: '/me', client_id: 'client-1',
        authorize_url: 'https://provider.example/oauth/authorize', token_url: 'https://provider.example/oauth/token',
        redirect_uri: 'https://app.example/integrations/oauth/callback', scopes: ['read'],
      },
      secret: 'oauth-client-secret-0123456789', reason,
    });
    expect(saved.status).toBe(200);
    const started = await api.call('post', `/settings/integrations/connections/${okey}/oauth/start`, { reason });
    expect(started.status).toBe(200);
    expect(started.body.authorize_url).toContain('code_challenge_method=S256');
    const wrong = await api.call('post', '/integrations/oauth/callback', { code: 'x', state: 'not-a-real-state' });
    expect([403, 422]).toContain(wrong.status);
    await db.query("UPDATE intfw_oauth_states SET expires_at = now() - interval '1 minute' WHERE consumed_at IS NULL");
    const state = new URL(started.body.authorize_url as string).searchParams.get('state')!;
    const expired = await api.call('post', '/integrations/oauth/callback', { code: 'x', state });
    expect([403, 422]).toContain(expired.status);
    // Browser GET callback: fixed in-app redirect only. A hostile next/return_to
    // is ignored (no open redirect) and code/state never reach the Location.
    const get = await api.call('get',
      '/integrations/oauth/callback?code=secret-code-xyz&state=not-a-real-state&next=https://evil.example/phish');
    expect(get.status).toBe(303);
    expect(get.headers.location).toBe('/admin/settings/security/integrations?oauth=failed');
    expect(String(get.headers.location)).not.toContain('secret-code-xyz');
    expect(String(get.headers.location)).not.toContain('evil.example');
    const bare = await api.call('get', '/integrations/oauth/callback?error=access_denied&return_to=https://evil.example');
    expect(bare.status).toBe(303);
    expect(bare.headers.location).toBe('/admin/settings/security/integrations?oauth=failed');
  });

  it('adopted config shapes for all six main kinds round-trip through the framework schema', async () => {
    const { api } = await adminApi(app, db);
    const shapes: Record<string, Record<string, unknown>> = {
      scim: { base_url: 'https://idp.example', issuer: 'https://idp.example/issuer' },
      esign: { base_url: 'https://sign.example', provider: 'generic' },
      erp: {
        base_url: 'https://erp.example', system_name: 'ERP hub', company_code: 'C100',
        direction: 'two_way', conflict_policy: 'manual', sync_interval_minutes: 60, push_path: '/push',
      },
      jira: { base_url: 'https://jira.example', project_key: 'OPS' },
      release: {
        base_url: 'https://release.example', system_name: 'Release hub',
        test_path: '/health', push_path: '/publish',
        notify_on: ['release_published'], message_format: 'card',
      },
      teams: { channel: 'ops-alerts', team_name: 'Operations', notify_on: ['task_created'], message_format: 'text' },
    };
    for (const [kind, config] of Object.entries(shapes)) {
      const saved = await api.call('put', '/settings/integrations/connections', {
        key: `${KEY}-${kind}`, provider: kind, display_name: kind, enabled: false,
        auth_type: 'none', config, reason,
      });
      expect(saved.status).toBe(200);
      expect(saved.body.config).toEqual(config);
    }
  });

  it('PLAN14-12: field-map preview door classifies rows, writes nothing, viewer/unknown/no-map refused', async () => {
    const { api } = await adminApi(app, db);
    const pkey = `${KEY}-preview`;
    const fieldMap = [
      { source: 'ItemCode', target: 'item_code', required: true },
      { source: 'Name', target: 'name', required: false },
    ];
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: pkey, provider: 'generic', display_name: 'Preview connector', enabled: false,
      auth_type: 'none', config: { base_url: 'https://preview.example', field_map: fieldMap }, reason,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.config.field_map).toEqual(fieldMap);
    // A duplicate target in the map refuses the save itself; nothing is stored.
    const dup = await api.call('put', '/settings/integrations/connections', {
      key: `${pkey}-dup`, provider: 'generic', display_name: 'Dup', enabled: false, auth_type: 'none',
      config: { field_map: [...fieldMap, { source: 'Other', target: 'name', required: false }] }, reason,
    });
    expect(dup.status).toBe(422);
    const before = await db.query('SELECT config, updated_at FROM intfw_connections WHERE key = $1', [pkey]);
    const previewed = await api.call('post', `/settings/integrations/connections/${pkey}/preview`, {
      rows: [
        { ItemCode: 'A-1', Name: 'Antenna' },
        { ItemCode: 'A-2', Foreign: 'x' },
        { Name: 'No code' },
      ],
      reason,
    });
    expect(previewed.status).toBe(200);
    expect(previewed.body).toMatchObject({ source: pkey, mode: 'preview', writes: 0, previewed: 1, rejected: 2 });
    expect(previewed.body.field_map).toEqual(fieldMap);
    expect(previewed.body.items[0]).toMatchObject({ row: 1, status: 'previewed', values: { item_code: 'A-1', name: 'Antenna' } });
    expect(previewed.body.items[1].status).toBe('rejected');
    expect(previewed.body.items[1].error).toContain('Foreign');
    expect(previewed.body.items[2].status).toBe('rejected');
    expect(previewed.body.items[2].error).toContain('ItemCode');
    const after = await db.query('SELECT config, updated_at FROM intfw_connections WHERE key = $1', [pkey]);
    expect(after.rows[0]).toEqual(before.rows[0]);
    const v = await viewer();
    expect((await v.call('post', `/settings/integrations/connections/${pkey}/preview`, { rows: [{ ItemCode: 'A-1' }], reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/connections/no-such-key/preview', { rows: [{ ItemCode: 'A-1' }], reason })).status).toBe(404);
    const noMap = await api.call('put', '/settings/integrations/connections', {
      key: `${pkey}-nomap`, provider: 'generic', display_name: 'No map', enabled: false,
      auth_type: 'none', config: { base_url: 'https://nomap.example' }, reason,
    });
    expect(noMap.status).toBe(200);
    expect((await api.call('post', `/settings/integrations/connections/${pkey}-nomap/preview`, { rows: [{ ItemCode: 'A-1' }], reason })).status).toBe(422);
    expect((await api.call('post', `/settings/integrations/connections/${pkey}/preview`, { rows: [], reason })).status).toBe(422);
  });

  it('stop and clear-secret buttons: disable keeps the secret, clear drops secret+tokens and stops, viewer and unknown key refused', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('post', `/settings/integrations/connections/${KEY}/disable`, { reason })).status).toBe(403);
    expect((await v.call('post', `/settings/integrations/connections/${KEY}/clear-secret`, { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/connections/no-such-key/disable', { reason })).status).toBe(404);
    expect((await api.call('post', '/settings/integrations/connections/no-such-key/clear-secret', { reason })).status).toBe(404);

    const stopped = await api.call('post', `/settings/integrations/connections/${KEY}/disable`, { reason });
    expect(stopped.status).toBe(200);
    expect(stopped.body.enabled).toBe(false);
    expect(stopped.body.has_secret).toBe(true);
    expect(stopped.body.display_name).toBe('Framework test');

    // A stopped OAuth connection cannot refresh its token.
    const okey = `${KEY}-oauth`;
    expect((await api.call('post', `/settings/integrations/connections/${okey}/disable`, { reason })).status).toBe(200);
    expect((await api.call('post', `/settings/integrations/connections/${okey}/oauth/refresh`, { reason })).status).toBe(422);

    const cleared = await api.call('post', `/settings/integrations/connections/${KEY}/clear-secret`, { reason });
    expect(cleared.status).toBe(200);
    expect(cleared.body.enabled).toBe(false);
    expect(cleared.body.has_secret).toBe(false);
    expect(cleared.body.oauth_connected).toBe(false);
    const row = await db.query(
      'SELECT secret_enc, oauth_access_enc, oauth_refresh_enc FROM intfw_connections WHERE key = $1', [KEY]);
    expect(row.rows[0].secret_enc).toBeNull();
    expect(row.rows[0].oauth_access_enc).toBeNull();
    expect(row.rows[0].oauth_refresh_enc).toBeNull();
    const events = await api.call('get', `/settings/integrations/connections/${KEY}/events`);
    const types = (events.body.items as { event_type: string }[]).map((e) => e.event_type);
    expect(types).toContain('connection_disabled');
    expect(types).toContain('secret_cleared');
  });

  it('delete connection button: row, secret and tokens are removed; viewer and unknown key refused', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    const dkey = `${KEY}-delete`;
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: dkey, provider: 'generic', display_name: 'Delete me', enabled: true,
      auth_type: 'api_key', config: { base_url: 'https://delete.example' }, secret: 'delete-secret', reason,
    });
    expect(saved.status).toBe(200);
    // A linked inbound source with live keys must not survive the delete:
    // the source is disabled in the same audited write.
    // A source is created switched off (4084): it goes live only with a field
    // map and an active key, so create it off, add the key, then enable it.
    const reg = (await db.query(`SELECT d.register_key, f.code AS field FROM register_definitions d
        JOIN register_fields f ON f.register_key = d.register_key AND NOT f.derived AND f.field_type = 'text'
       WHERE d.record_types = ARRAY[]::text[] AND NOT d.site_scoped ORDER BY d.register_key, f.sort_order, f.code LIMIT 1`)).rows[0] as
      { register_key: string; field: string };
    const srcCode = `del-${Date.now()}`;
    const srcBody = {
      code: srcCode, label: 'Delete link', register_key: reg.register_key,
      field_map: [{ from: 'po.number', to: reg.field }], reason,
    };
    const src = await api.call('post', '/settings/integrations/inbound/sources', { ...srcBody, enabled: false });
    expect(src.status).toBe(200);
    const srcRow = await db.query('SELECT id FROM inbound_sources WHERE code = $1', [srcCode]);
    const srcKey = await api.call('post', `/settings/integrations/inbound/sources/${srcRow.rows[0].id}/keys`, { reason });
    expect(srcKey.status).toBe(200);
    const srcLive = await api.call('put', `/settings/integrations/inbound/sources/${srcRow.rows[0].id}`,
      { ...srcBody, enabled: true });
    expect(srcLive.status).toBe(200);
    const linked = await api.call('put', `/settings/integrations/inbound/sources/${srcRow.rows[0].id}/framework`, {
      connection_key: dkey, allowed_events: [], reason,
    });
    expect(linked.status).toBe(200);
    expect((await v.call('post', `/settings/integrations/connections/${dkey}/delete`, { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/connections/no-such-key/delete', { reason })).status).toBe(404);
    const deleted = await api.call('post', `/settings/integrations/connections/${dkey}/delete`, { reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ key: dkey, deleted: true });
    expect(JSON.stringify(deleted.body)).not.toContain('delete-secret');
    const row = await db.query('SELECT id FROM intfw_connections WHERE key = $1', [dkey]);
    expect(row.rows).toHaveLength(0);
    const list = await api.call('get', '/settings/integrations/connections');
    expect((list.body.items as { key: string }[]).map((c) => c.key)).not.toContain(dkey);
    expect((await api.call('post', `/settings/integrations/connections/${dkey}/delete`, { reason })).status).toBe(404);
    expect((await api.call('post', `/settings/integrations/connections/${dkey}/test`, { reason })).status).toBe(404);
    expect((await api.call('post', `/settings/integrations/connections/${dkey}/disable`, { reason })).status).toBe(404);
    const srcAfter = await db.query(
      'SELECT enabled, connection_key FROM inbound_sources WHERE code = $1', [srcCode]);
    expect(srcAfter.rows[0].enabled).toBe(false);
    expect(srcAfter.rows[0].connection_key).toBeNull();
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'intfw_connection_deleted' AND entity_id = $1", [dkey]);
    expect(audit.rows[0].n).toBe(1);
  });

  it('adoption: a main connector (release) stores its secret in the vault and tests/rotates through the framework, no duplicate entry', async () => {
    // Release is the adoption kind on purpose: no sibling suite drives it, and it is enabled by
    // default, so this test never flips a shared kind other parallel suites depend on (the scim
    // kind raced external-integrations/scim-patch on the shared database). It stays enabled
    // throughout and is restored secret-free in finally, even when an assertion fails.
    const { api } = await adminApi(app, db);
    try {
      const saved = await api.call('put', '/settings/integrations/external/release', {
        enabled: true,
        config: {
          base_url: 'https://release.example', system_name: 'Release hub',
          test_path: '/health', push_path: '/publish',
          notify_on: ['release_published'], message_format: 'card',
        },
        secret: 'adoption-secret-0123456789', reason,
      });
      expect(saved.status).toBe(200);
      const row = await db.query("SELECT secret_enc FROM ext_integration_settings WHERE kind = 'release'");
      expect(row.rows[0].secret_enc).toMatch(/^v2:/);
      // Concurrent adoption: both calls succeed, exactly one mirror row exists.
      const [t1, t2] = await Promise.all([
        api.call('post', '/settings/integrations/connections/release/test', { reason }),
        api.call('post', '/settings/integrations/connections/release/test', { reason }),
      ]);
      expect(t1.status).toBe(200);
      expect(t2.status).toBe(200);
      const tested = t1;
      expect(['ok', 'auth_failed', 'expired', 'unreachable', 'provider_error', 'not_configured']).toContain(tested.body.status);
      const mirrors = await db.query("SELECT config FROM intfw_connections WHERE key = 'release'");
      expect(mirrors.rows).toHaveLength(1);
      // The whole ext config is preserved in the mirror, not just base_url.
      expect(mirrors.rows[0].config).toMatchObject({
        base_url: 'https://release.example', system_name: 'Release hub',
        notify_on: ['release_published'], message_format: 'card',
        test_path: '/health', push_path: '/publish',
      });
      // Create-if-absent: a later ext config edit never overwrites the mirror.
      const edited = await api.call('put', '/settings/integrations/external/release', {
        enabled: true, config: { base_url: 'https://other.example', system_name: 'Changed' }, reason,
      });
      expect(edited.status).toBe(200);
      expect((await api.call('post', '/settings/integrations/connections/release/test', { reason })).status).toBe(200);
      const afterEdit = await db.query("SELECT config FROM intfw_connections WHERE key = 'release'");
      expect(afterEdit.rows[0].config.base_url).toBe('https://release.example');
      expect(afterEdit.rows[0].config.system_name).toBe('Release hub');
      const rotated = await api.call('post', '/settings/integrations/connections/release/rotate-secret', { reason });
      expect(rotated.status).toBe(200);
      const after = await db.query("SELECT secret_enc FROM ext_integration_settings WHERE kind = 'release'");
      expect(after.rows[0].secret_enc).toMatch(/^v2:/);
      expect(after.rows[0].secret_enc).not.toBe(row.rows[0].secret_enc);
      expect(JSON.stringify(rotated.body)).not.toContain('adoption-secret');
      const stopped = await api.call('post', '/settings/integrations/connections/release/disable', { reason });
      expect(stopped.status).toBe(200);
      expect(stopped.body.enabled).toBe(false);
      const extOff = await db.query("SELECT enabled, secret_enc FROM ext_integration_settings WHERE kind = 'release'");
      expect(extOff.rows[0].enabled).toBe(false);
      expect(extOff.rows[0].secret_enc).toMatch(/^v2:/);
      const cleared = await api.call('post', '/settings/integrations/connections/release/clear-secret', { reason });
      expect(cleared.status).toBe(200);
      expect(cleared.body.has_secret).toBe(false);
      const extCleared = await db.query("SELECT enabled, secret_enc FROM ext_integration_settings WHERE kind = 'release'");
      expect(extCleared.rows[0].enabled).toBe(false);
      expect(extCleared.rows[0].secret_enc).toBeNull();
      // Delete removes the mirror and wipes the connector's own config +
      // secret: nothing revives it, and a second delete/test/stop is a 404.
      const deleted = await api.call('post', '/settings/integrations/connections/release/delete', { reason });
      expect(deleted.status).toBe(200);
      expect(deleted.body).toMatchObject({ key: 'release', deleted: true });
      const mirrorGone = await db.query("SELECT id FROM intfw_connections WHERE key = 'release'");
      expect(mirrorGone.rows).toHaveLength(0);
      const extDeleted = await db.query("SELECT enabled, secret_enc, config FROM ext_integration_settings WHERE kind = 'release'");
      expect(extDeleted.rows[0].enabled).toBe(false);
      expect(extDeleted.rows[0].secret_enc).toBeNull();
      expect(extDeleted.rows[0].config).toEqual({});
      expect((await api.call('post', '/settings/integrations/connections/release/delete', { reason })).status).toBe(404);
      expect((await api.call('post', '/settings/integrations/connections/release/test', { reason })).status).toBe(404);
      expect((await api.call('post', '/settings/integrations/connections/release/disable', { reason })).status).toBe(404);
      const mirrorStillGone = await db.query("SELECT id FROM intfw_connections WHERE key = 'release'");
      expect(mirrorStillGone.rows).toHaveLength(0);
    } finally {
      const restored = await api.call('put', '/settings/integrations/external/release', {
        enabled: true, config: {}, clear_secret: true, reason,
      });
      expect(restored.status).toBe(200);
      const connOff = await api.call('put', '/settings/integrations/connections', {
        key: 'release', provider: 'release', display_name: 'release', enabled: false,
        auth_type: 'api_key', config: {}, clear_secret: true, reason,
      });
      expect(connOff.status).toBe(200);
    }
  });

  it('points 11-12: template save is smoke-gated, enable is immediate, health carries sync/errors/audit', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    const akey = `${KEY}-act`;
    const templates = await api.call('get', '/settings/integrations/connections/templates');
    expect(templates.status).toBe(200);
    // INT-06: ServiceNow + Zendesk ITSM templates join the catalogue; union with
    // main's kms_hsm template (package 39): 20 + 2 + 1 = 23.
    expect(templates.body.items).toHaveLength(23);
    expect(templates.body.items.map((t: { key: string }) => t.key)).toEqual(
      expect.arrayContaining(['servicenow', 'zendesk', 'kms_hsm']));
    expect(templates.body.activation_templates).toHaveLength(14);
    expect(templates.body.items).toHaveLength(22);
    expect(templates.body.activation_templates).toHaveLength(16);
    // The gate refuses to save a brand-new template connection as enabled.
    const gated = await api.call('put', '/settings/integrations/connections', {
      key: akey, provider: 'connect', display_name: 'Connect', enabled: true,
      auth_type: 'none', config: { template: 'connect' }, reason,
    });
    expect(gated.status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: akey, provider: 'connect', display_name: 'Connect', enabled: false,
      auth_type: 'none', config: { template: 'connect' }, reason,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(false);
    expect(saved.body.config).toMatchObject({
      template: 'connect', hosting_mode: 'embedded', smoke_gate: 'enforce',
    });
    const smoke = await api.call('post', `/settings/integrations/connections/${akey}/smoke-test`, { reason });
    expect(smoke.status).toBe(200);
    expect(smoke.body.passed).toBe(true);
    expect(smoke.body.test.status).toBe('ok');
    const enabled = await api.call('post', `/settings/integrations/connections/${akey}/activation`, { reason });
    expect(enabled.status).toBe(200);
    expect(enabled.body).toMatchObject({ key: akey, enabled: true, effective: 'immediate' });
    expect(enabled.body.connection.enabled).toBe(true);
    const health = await api.call('get', `/settings/integrations/connections/${akey}/health`);
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('healthy');
    expect(health.body.last_successful_sync_at).toBeTruthy();
    expect(health.body.activation.smoke.passed).toBe(true);
    expect(Array.isArray(health.body.audit_trail)).toBe(true);
    expect(health.body.audit_trail.length).toBeGreaterThan(0);
    expect(JSON.stringify(health.body)).not.toContain('secret_enc');
    // Re-saving the exact enabled configuration passes the gate unchanged.
    const list = await api.call('get', '/settings/integrations/connections');
    const mine = (list.body.items as { key: string; config: unknown; activation: { health: { status: string } } }[])
      .find((c) => c.key === akey);
    expect(mine?.activation.health.status).toBe('healthy');
    expect(list.body.templates).toHaveLength(16);
    const resaved = await api.call('put', '/settings/integrations/connections', {
      key: akey, provider: 'connect', display_name: 'Connect', enabled: true,
      auth_type: 'none', config: mine?.config, reason,
    });
    expect(resaved.status).toBe(200);
    // Webhook renewal without a callback/provider support is a plain refusal.
    expect((await api.call('post', `/settings/integrations/connections/${akey}/webhook/renew`, { reason })).status).toBe(422);
    expect((await v.call('get', `/settings/integrations/connections/${akey}/health`)).status).toBe(403);
    expect((await v.call('post', `/settings/integrations/connections/${akey}/activation`, { reason })).status).toBe(403);
    expect((await api.call('get', '/settings/integrations/connections/no-such-key/health')).status).toBe(404);
  });

  it('package 54: ServiceNow/Zendesk stay OFF and gated until a fresh native test passes; delete removes links', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    const zkey = `${KEY}-zd`;
    const saved = await api.call('put', '/settings/integrations/connections', {
      key: zkey, provider: 'zendesk', display_name: 'Zendesk', enabled: false, auth_type: 'api_key',
      config: { base_url: 'https://127.0.0.1', username: 'agent@acme.example',
        direction: 'two_way', conflict_policy: 'manual', page_size: 100,
        field_map: [{ source: 'custom_field_42', target: 'site_code', required: false }] },
      secret: 'zendesk-secret-0123456789', reason,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(false);
    expect(saved.body.config).toMatchObject({ template: 'zendesk', template_key: 'zendesk', smoke_gate: 'enforce' });
    expect(JSON.stringify(saved.body)).not.toContain('zendesk-secret');
    // Use doors refuse while OFF; enabling without a passed native test refuses.
    expect((await api.call('post', `/settings/integrations/connections/${zkey}/itsm/sync`, { reason })).status).toBe(422);
    expect((await api.call('post', `/settings/integrations/connections/${zkey}/itsm/push`,
      { action: 'create', title: 'Down', reason })).status).toBe(422);
    expect((await v.call('post', `/settings/integrations/connections/${zkey}/itsm/sync`, { reason })).status).toBe(403);
    // Native test against a private address is refused by pinned-https (SSRF),
    // recorded, and never echoes the secret; activation stays refused.
    const tested = await api.call('post', `/settings/integrations/connections/${zkey}/test`, { reason });
    expect(tested.status).toBe(200);
    expect(tested.body.status).not.toBe('ok');
    expect(JSON.stringify(tested.body)).not.toContain('zendesk-secret');
    expect((await api.call('post', `/settings/integrations/connections/${zkey}/activation`, { reason })).status).toBe(422);
    // Full delete removes the connection and its ticket links; audit stays.
    await db.query(
      `INSERT INTO support_tickets (ref, title, body, category, priority, state, reporter_id,
         delivery_mode, itsm_provider, itsm_external_id)
       VALUES ('TKT-2026-' || lpad(nextval('support_ticket_seq')::text, 4, '0'),
         'External ticket', 'Synced from zendesk.', 'incident', 'P3', 'sent',
         '00000000-0000-0000-0000-000000000000', 'webhook', 'zendesk', $1)
       ON CONFLICT (itsm_provider, itsm_external_id) WHERE itsm_provider IS NOT NULL DO NOTHING`,
      [`${KEY}-ext`]);
    const deleted = await api.call('post', `/settings/integrations/connections/${zkey}/delete`, { reason });
    expect(deleted.status).toBe(200);
    // The link columns are cleared; the local ticket itself stays.
    const links = await db.query("SELECT count(*)::int AS n FROM support_tickets WHERE itsm_provider = 'zendesk' AND itsm_external_id = $1", [`${KEY}-ext`]);
    expect(links.rows[0].n).toBe(0);
    const conn = await db.query('SELECT count(*)::int AS n FROM intfw_connections WHERE key = $1', [zkey]);
    expect(conn.rows[0].n).toBe(0);
  });
});

describe('inbound webhook signing window (9996)', () => {
  it('honours the per-source replay window and rejects outside it', () => {
    const now = 1_800_000_000_000;
    expect(timestampFresh('1800000000', now, 60)).toBe(true);
    expect(timestampFresh('1799999900', now, 60)).toBe(false);
    expect(timestampFresh('1799999900', now, 300)).toBe(true);
    expect(timestampFresh('1799999900', now, 99999)).toBe(true); // out of range falls back to 300
    expect(timestampFresh(undefined, now, 60)).toBe(false);
  });
  it('signed test body verifies only with the key secret', () => {
    const sig = `sha256=${signInbound('s3cret', '1800000000', 'nonce-1234', '{"event":"test"}')}`;
    expect(verifyInbound('s3cret', '1800000000', 'nonce-1234', '{"event":"test"}', sig)).toBe(true);
    expect(verifyInbound('wrong', '1800000000', 'nonce-1234', '{"event":"test"}', sig)).toBe(false);
  });
});
