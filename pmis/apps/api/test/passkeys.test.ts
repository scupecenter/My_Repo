import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/auth/rate-limiter';
import { isPrivateAddress, parsePasskeyBaseUrl, passkeyRpConfig, probePasskeyBaseUrl, resolvePasskeyBaseUrl } from '../src/auth/passkeys.service';
import { TwoFactorService } from '../src/auth/two-factor.service';
import { base32Decode, hotp, stepOf } from '../src/common/totp';
import { Api, makeUser, startApp, superDb, TestUser } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';
import { authenticator } from './webauthn-authenticator';

/**
 * Passkeys (migration 0294, contract 0.15.194): off by default; an admin turns them on; an account with two-step verification adds a passkey and signs in with it instead
 * of the code; the code path, replay, counter rollback, revoke and the admin recovery all hold; turning the setting off changes nothing for the code path.
 * The public address is a setting too (migration 9634, contract 0.15.9634): the stored address first, APP_BASE_URL second.
 */
const BASE = 'https://workspace.example.test';
const rp = { rpId: 'workspace.example.test', rpName: 'Workspace', origins: [BASE] };
const REASON = 'Owner decision for the test';
let app: NestExpressApplication;
let db: Pg;
let admin: Actor;
const clock = { t: Date.UTC(2026, 10, 3, 10, 0, 0), now(): number { return this.t; } };
const tick = (): void => { clock.t += 30_000; };

beforeAll(async () => {
  app = await startApp({ appBaseUrl: BASE });
  db = await superDb();
  app.get(TwoFactorService).setClock(clock);
  admin = await plainAdmin(app, db);
});
beforeEach(() => app.get(RateLimiter).reset());
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{"enabled": false, "base_url": null}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'security.passkeys'`);
  await db.end();
  await app.close();
});

const codeOf = (secret: string): string => hotp(base32Decode(secret), stepOf(clock.t));
const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const setting = (enabled: boolean) => admin.api.call('get', '/settings/passkeys').then((r) => admin.api.call('put', '/settings/passkeys', { enabled, reason: REASON }, { 'If-Match': etag(r) }));

interface Enrolled { user: TestUser; api: Api; secret: string }
async function enrolledUser(): Promise<Enrolled> {
  const user = await makeUser(db, { assigned: true });
  const on = await admin.api.call('put', `/users/${user.id}/two-factor`, { enabled: true, reason: 'policy' });
  expect(on.status).toBe(200);
  const api = new Api(app);
  await api.login(user.email, user.password);
  const start = await api.pendingCall('/auth/local/2fa/enrol/start', { enrol_code: on.body.enrol_code });
  const secret = start.body.secret as string;
  tick();
  const confirm = await api.pendingCall('/auth/local/2fa/enrol/confirm', { code: codeOf(secret), enrol_code: on.body.enrol_code });
  expect(confirm.status).toBe(200);
  api.adopt(confirm, confirm.body.session);
  return { user, api, secret };
}
const addPasskey = async (e: Enrolled, label = 'Phone') => {
  const a = authenticator(rp);
  tick();
  expect((await e.api.stepUp(e.user.password, { code: codeOf(e.secret) })).status).toBe(200);
  const o = await e.api.call('post', '/me/passkeys/register/options');
  expect(o.status).toBe(200);
  const v = await e.api.call('post', '/me/passkeys/register/verify', { label, response: a.register(o.body.challenge as string) });
  return { a, o, v };
};
const startSignIn = async (e: Enrolled) => {
  await app.get(RateLimiter).reset();
  const api = new Api(app);
  const login = await api.login(e.user.email, e.user.password);
  expect(login.body).toMatchObject({ authenticated: false, next: 'two_factor' });
  return api;
};

describe('off by default', () => {
  it('the setting reads off and ready, a user cannot add a passkey, and the code sign-in is as before', async () => {
    const r = await admin.api.call('get', '/settings/passkeys');
    expect(r.body).toMatchObject({ enabled: false, ready: true, can_edit: true, base_url: null, effective_base_url: BASE, base_url_source: 'env', env_base_url: BASE });
    const e = await enrolledUser();
    tick();
    expect((await e.api.stepUp(e.user.password, { code: codeOf(e.secret) })).status).toBe(200);
    expect((await e.api.call('post', '/me/passkeys/register/options')).status).toBe(409);
    const api = await startSignIn(e);
    const o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect(o.status).toBe(200);
    expect(o.body).toEqual({ available: false, options: null });
    tick();
    const ok = await api.pendingCall('/auth/local/2fa', { code: codeOf(e.secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.authenticated).toBe(true);
  });

  it('only a System Admin changes it, with a reason, a step-up and If-Match; each change is audited', async () => {
    const plain = new Api(app);
    const u = await makeUser(db, { assigned: true });
    await plain.login(u.email, u.password);
    const tag = etag(await admin.api.call('get', '/settings/passkeys'));
    expect((await admin.api.call('put', '/settings/passkeys', { enabled: true, reason: REASON })).status).toBe(428);
    expect((await admin.api.call('put', '/settings/passkeys', { enabled: true, reason: 'ab' }, { 'If-Match': tag })).status).toBe(422);
    expect([401, 403]).toContain((await plain.call('put', '/settings/passkeys', { enabled: true, reason: REASON }, { 'If-Match': tag })).status);
    const on = await setting(true);
    expect(on.status).toBe(200);
    expect(on.body.enabled).toBe(true);
    expect((await setting(true)).status).toBe(409);
    expect((await setting(false)).status).toBe(200);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'passkeys_update' AND entity_id = 'security.passkeys'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it('the whole setting deletes (9634): reads as never set, no resurrection, second delete 409, audited', async () => {
    const plain = new Api(app);
    const u = await makeUser(db, { assigned: true });
    await plain.login(u.email, u.password);
    await plain.stepUp(u.password);
    const tag0 = etag(await admin.api.call('get', '/settings/passkeys'));
    const saved = await admin.api.call('put', '/settings/passkeys', { enabled: false, base_url: 'https://passkeys.example.test', reason: REASON }, { 'If-Match': tag0 });
    expect(saved.status).toBe(200);
    expect(saved.body.base_url).toBe('https://passkeys.example.test');
    expect((await admin.api.call('delete', '/settings/passkeys', { reason: REASON })).status).toBe(428);
    expect([401, 403]).toContain((await plain.call('delete', '/settings/passkeys', { reason: REASON }, { 'If-Match': etag(saved) })).status);
    const gone = await admin.api.call('delete', '/settings/passkeys', { reason: REASON }, { 'If-Match': etag(saved) });
    expect(gone.status).toBe(200);
    expect(gone.body).toMatchObject({ enabled: false, base_url: null, updated_at: null, effective_base_url: BASE, base_url_source: 'env' });
    const read = await admin.api.call('get', '/settings/passkeys');
    expect(read.body).toMatchObject({ enabled: false, base_url: null, updated_at: null });
    expect((await admin.api.call('delete', '/settings/passkeys', { reason: REASON }, { 'If-Match': etag(read) })).status).toBe(409);
    const audit = await db.query(`SELECT before FROM audit_log WHERE action = 'passkeys_delete' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0].before).toMatchObject({ base_url: 'https://passkeys.example.test' });
    // a fresh explicit save recreates it; the deleted address stays gone
    expect((await setting(true)).status).toBe(200);
    const back = await admin.api.call('get', '/settings/passkeys');
    expect(back.body).toMatchObject({ enabled: true, base_url: null });
    expect((await setting(false)).status).toBe(200);
  });
});

describe('with passkeys on', () => {
  beforeAll(async () => { expect((await setting(true)).status).toBe(200); });

  it('an account without two-step verification cannot add a passkey (it is next to the code, never instead of the password)', async () => {
    const u = await makeUser(db, { assigned: true });
    const api = new Api(app);
    const login = await api.login(u.email, u.password);
    api.adopt(login, login.body);
    await api.stepUp(u.password);
    const r = await api.call('post', '/me/passkeys/register/options');
    expect(r.status).toBe(409);
    const mine = await api.call('get', '/me/passkeys');
    expect(mine.body).toMatchObject({ enabled: true, can_add: false, items: [] });
  });

  it('adds a passkey (step-up needed, no key material in the answer), lists it, signs in with it, and the code still works', async () => {
    const e = await enrolledUser();
    const noStep = await e.api.call('post', '/me/passkeys/register/options');
    expect([401, 409]).toContain(noStep.status);
    const { a, v } = await addPasskey(e);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ label: 'Phone' });
    expect(JSON.stringify(v.body)).not.toMatch(/public_key|credential_id/);
    const mine = await e.api.call('get', '/me/passkeys');
    expect(mine.body.items).toHaveLength(1);

    const api = await startSignIn(e);
    const o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect(o.body.available).toBe(true);
    const ch = o.body.options.challenge as string;
    const ok = await api.pendingCall('/auth/local/2fa/passkey', { response: a.assert(ch, 3) });
    expect(ok.status).toBe(200);
    expect(ok.body.authenticated).toBe(true);
    // the pending sign-in is single use
    const again = await api.pendingCall('/auth/local/2fa/passkey', { response: a.assert(ch, 4) });
    expect(again.status).toBe(401);

    // the code path is untouched
    const api2 = await startSignIn(e);
    tick();
    expect((await api2.pendingCall('/auth/local/2fa', { code: codeOf(e.secret) })).status).toBe(200);
    const sec = await db.query(`SELECT detail FROM security_log WHERE user_id = $1 AND event = 'two_factor_passed' ORDER BY id DESC`, [e.user.id]);
    expect(sec.rows.map((r) => r.detail.via)).toContain('passkey');
  });

  it('refuses a replayed challenge, a counter that did not move forward, another account\'s key, and a wrong origin', async () => {
    const e = await enrolledUser();
    const { a } = await addPasskey(e);
    const other = authenticator(rp);
    // first use at counter 5
    let api = await startSignIn(e);
    let o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    const ch1 = o.body.options.challenge as string;
    const good = a.assert(ch1, 5);
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: good })).status).toBe(200);
    // replay of the same signed response on a fresh sign-in (old challenge is spent)
    api = await startSignIn(e);
    await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: good })).status).toBe(401);
    // counter not forward
    api = await startSignIn(e);
    o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: a.assert(o.body.options.challenge as string, 5) })).status).toBe(401);
    // unknown key, wrong origin
    api = await startSignIn(e);
    o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: other.assert(o.body.options.challenge as string, 9) })).status).toBe(401);
    api = await startSignIn(e);
    o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: a.assert(o.body.options.challenge as string, 9, { origin: 'https://evil.test' }) })).status).toBe(401);
    // junk
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: { id: 'x' } })).status).toBe(422);
    expect((await api.pendingCall('/auth/local/2fa/passkey', { nope: 1 })).status).toBe(422);
    // no pending cookie at all
    expect((await new Api(app).call('post', '/auth/local/2fa/passkey', { response: good })).status).toBe(401);
  });

  it('the account holder removes a passkey (the row stays, revoked), an admin revokes the rest, and the code path works the whole time', async () => {
    const e = await enrolledUser();
    const { v } = await addPasskey(e, 'One');
    await addPasskey(e, 'Two');
    tick();
    expect((await e.api.stepUp(e.user.password, { code: codeOf(e.secret) })).status).toBe(200);
    expect((await e.api.call('delete', `/me/passkeys/${v.body.id as string}`)).status).toBe(204);
    expect((await e.api.call('delete', `/me/passkeys/${v.body.id as string}`)).status).toBe(404);
    expect((await e.api.call('get', '/me/passkeys')).body.items).toHaveLength(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM auth_passkey WHERE user_id = $1`, [e.user.id])).rows[0].n).toBe(2);
    expect((await e.api.call('post', `/users/${e.user.id}/passkeys/revoke`, { reason: REASON })).status).toBe(403);
    const rev = await admin.api.call('post', `/users/${e.user.id}/passkeys/revoke`, { reason: 'Lost phone, owner asked' });
    expect(rev.status).toBe(200);
    expect(rev.body).toEqual({ revoked: 1 });
    const api = await startSignIn(e);
    expect((await api.pendingCall('/auth/local/2fa/passkey/options', {})).body.available).toBe(false);
    tick();
    expect((await api.pendingCall('/auth/local/2fa', { code: codeOf(e.secret) })).status).toBe(200);
  });

  it('turning the setting off stops the passkey option and keeps the rows; turning it on again brings them back', async () => {
    const e = await enrolledUser();
    const { a } = await addPasskey(e);
    expect((await setting(false)).status).toBe(200);
    let api = await startSignIn(e);
    expect((await api.pendingCall('/auth/local/2fa/passkey/options', {})).body.available).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM auth_passkey WHERE user_id = $1 AND revoked_at IS NULL`, [e.user.id])).rows[0].n).toBe(1);
    expect((await setting(true)).status).toBe(200);
    api = await startSignIn(e);
    const o = await api.pendingCall('/auth/local/2fa/passkey/options', {});
    expect(o.body.available).toBe(true);
    expect((await api.pendingCall('/auth/local/2fa/passkey', { response: a.assert(o.body.options.challenge as string, 2) })).status).toBe(200);
  });
});

describe('the base URL as a setting (migration 9634)', () => {
  const putSetting = async (body: Record<string, unknown>) => {
    const r = await admin.api.call('get', '/settings/passkeys');
    return admin.api.call('put', '/settings/passkeys', { reason: REASON, ...body }, { 'If-Match': etag(r) });
  };
  afterAll(async () => { await putSetting({ enabled: false, base_url: null }); });

  it('refuses an unusable address with a plain error and stores nothing', async () => {
    for (const base_url of ['http://sham.example.test', 'not a url', 'ftp://sham.example.test', 'https://user@sham.example.test', 'https://sham.example.test?x=1']) {
      const r = await putSetting({ enabled: false, base_url });
      expect(r.status).toBe(400);
    }
    expect((await admin.api.call('get', '/settings/passkeys')).body).toMatchObject({ base_url: null, base_url_source: 'env' });
  });

  it('stores a usable address (normalised), reports where the address comes from, and clearing it falls back to the server env', async () => {
    const saved = await putSetting({ enabled: false, base_url: 'https://passkeys.example.test/' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ base_url: 'https://passkeys.example.test', effective_base_url: 'https://passkeys.example.test', base_url_source: 'setting', env_base_url: BASE, ready: true });
    const cleared = await putSetting({ enabled: false, base_url: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ base_url: null, effective_base_url: BASE, base_url_source: 'env', env_base_url: BASE, ready: true });
  });

  it('turning passkeys on with a stored address works, and the address is audited with the change', async () => {
    expect((await putSetting({ enabled: false, base_url: 'HTTPS://Passkeys.Example.Test' })).body).toMatchObject({ base_url: 'https://passkeys.example.test' });
    const on = await putSetting({ enabled: true });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ enabled: true, base_url: 'https://passkeys.example.test', effective_base_url: 'https://passkeys.example.test' });
    const audit = await db.query(`SELECT after FROM audit_log WHERE action = 'passkeys_update' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0].after).toMatchObject({ base_url: 'https://passkeys.example.test' });
    expect((await putSetting({ enabled: false, base_url: null })).status).toBe(200);
  });

  it('the address rules are pure: usable addresses normalise, unusable ones fail, the stored setting beats the env', () => {
    expect(parsePasskeyBaseUrl('https://Sham.Example.Test/')).toBe('https://sham.example.test');
    expect(parsePasskeyBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(parsePasskeyBaseUrl('')).toBeNull();
    expect(parsePasskeyBaseUrl(null)).toBeNull();
    expect(parsePasskeyBaseUrl(undefined)).toBeNull();
    for (const bad of ['http://sham.example.test', 'ftp://sham.example.test', 'not a url', 'https://user@sham.example.test', 'https://sham.example.test/x?y=1']) {
      expect(() => parsePasskeyBaseUrl(bad)).toThrow();
    }
    expect(passkeyRpConfig(null)).toBeNull();
    expect(passkeyRpConfig('http://sham.example.test')).toBeNull();
    expect(passkeyRpConfig('https://sham.example.test')).toMatchObject({ rpId: 'sham.example.test', origins: ['https://sham.example.test'] });
    // The relying-party name comes from the display-name source, never a legacy hard-coded name.
    expect(passkeyRpConfig('https://sham.example.test')?.rpName).toBe('Sham EPM');
    expect(passkeyRpConfig('https://sham.example.test', 'Acme Telecom')?.rpName).toBe('Acme Telecom');
    expect(passkeyRpConfig('https://sham.example.test', '  ')?.rpName).toBe('Sham EPM');
    expect(passkeyRpConfig('http://localhost:3000')).toMatchObject({ rpId: 'localhost' });
    expect(resolvePasskeyBaseUrl('https://stored.example.test', BASE)).toBe('https://stored.example.test');
    expect(resolvePasskeyBaseUrl(null, BASE)).toBe(BASE);
    expect(resolvePasskeyBaseUrl(null, undefined)).toBeNull();
  });
});

describe('passkey live connection test (migration 9634)', () => {
  const res = (status: number, body = '') => ({ status, body: Buffer.from(body) });

  it('reports a missing or non-https address honestly, without any request', async () => {
    let calls = 0;
    const pinnedFetchFn = async () => { calls += 1; return res(200); };
    expect((await probePasskeyBaseUrl(null, { pinnedFetchFn })).reason).toBe('base_url_missing');
    expect((await probePasskeyBaseUrl('http://sham.example.test', { pinnedFetchFn })).reason).toBe('base_url_not_https');
    expect(calls).toBe(0);
  });

  it('refuses a private address before contacting it (pinned SSRF guard)', async () => {
    // No seam: the production probe resolves once and connects only to the checked addresses
    // (pinnedFetch), and a private literal is refused inside that same attempt, before any socket,
    // so a second DNS answer (rebinding) can never steer the request to a private address.
    const r = await probePasskeyBaseUrl('https://10.0.0.5');
    expect(r).toMatchObject({ ok: false, reason: 'private_address', http_status: null });
    expect(isPrivateAddress('192.168.1.1')).toBe(true);
    expect(isPrivateAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateAddress('100.64.0.1')).toBe(true);
    expect(isPrivateAddress('203.0.114.10')).toBe(false);
  });

  it('succeeds when the WebAuthn discovery document lists this origin, body capped', async () => {
    const seen: (number | null)[] = [];
    const pinnedFetchFn = async (url: string, cap: number | null) => {
      seen.push(cap);
      return url.endsWith('/.well-known/webauthn')
        ? res(200, JSON.stringify({ origins: ['https://sham.example.test'] })) : res(200);
    };
    const r = await probePasskeyBaseUrl('https://sham.example.test', { pinnedFetchFn });
    expect(r).toMatchObject({ ok: true, reason: 'ok', rp_id: 'sham.example.test', webauthn_discovery: 'found', http_status: 200 });
    expect(seen).toEqual([64 * 1024]);
  });

  it('fails honestly when discovery does not list this origin, on redirect, and when unreachable', async () => {
    const wrong = await probePasskeyBaseUrl('https://sham.example.test', {
      pinnedFetchFn: async () => res(200, JSON.stringify({ origins: ['https://other.example.test'] })),
    });
    expect(wrong).toMatchObject({ ok: false, reason: 'discovery_invalid', webauthn_discovery: 'invalid' });
    const redir = await probePasskeyBaseUrl('https://sham.example.test', { pinnedFetchFn: async () => res(301) });
    expect(redir).toMatchObject({ ok: false, reason: 'redirect', http_status: 301 });
    const down = await probePasskeyBaseUrl('https://sham.example.test', {
      pinnedFetchFn: async () => { throw new Error('connect ECONNREFUSED'); },
    });
    expect(down).toMatchObject({ ok: false, reason: 'unreachable', http_status: null });
    expect(down.detail_en).not.toContain('ECONNREFUSED');
  });

  it('refuses an oversized discovery body instead of reading it into memory', async () => {
    const r = await probePasskeyBaseUrl('https://sham.example.test', {
      pinnedFetchFn: async () => { throw new Error('response body larger than 65536 bytes'); },
    });
    expect(r).toMatchObject({ ok: false, reason: 'discovery_invalid', webauthn_discovery: 'invalid' });
  });

  it('falls back to the address itself when there is no discovery document, root body unread', async () => {
    const seen: (number | null)[] = [];
    const pinnedFetchFn = async (url: string, cap: number | null) => {
      seen.push(cap);
      return url.endsWith('/.well-known/webauthn') ? res(404) : res(200);
    };
    const r = await probePasskeyBaseUrl('https://sham.example.test', { pinnedFetchFn });
    expect(r).toMatchObject({ ok: true, reason: 'ok', webauthn_discovery: 'not_found' });
    expect(seen).toEqual([64 * 1024, null]);
  });

  it('refuses a localhost address in production without any request; development may test it', async () => {
    let calls = 0;
    const fetchFn = async () => { calls += 1; return { status: 200, text: async () => JSON.stringify({ origins: ['http://localhost:3000'] }) }; };
    const prod = await probePasskeyBaseUrl('http://localhost:3000', { fetchFn, nodeEnv: 'production' });
    expect(prod).toMatchObject({ ok: false, reason: 'private_address' });
    expect(calls).toBe(0);
    const dev = await probePasskeyBaseUrl('http://localhost:3000', { fetchFn, nodeEnv: 'development' });
    expect(dev).toMatchObject({ ok: true, reason: 'ok', webauthn_discovery: 'found' });
    expect(calls).toBe(1);
  });

  it('tests a development loopback address through the real loopback transport, no fetch seam', async () => {
    let origin = '';
    const server = createServer((req, res) => {
      if (req.url === '/.well-known/webauthn') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ origins: [origin] }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect(await probePasskeyBaseUrl(origin, { nodeEnv: 'development' }))
        .toMatchObject({ ok: true, reason: 'ok', webauthn_discovery: 'found', http_status: 200 });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it('the endpoint needs settings edit (not view), and every result is audited', async () => {
    const plain = new Api(app);
    const u = await makeUser(db, { assigned: true });
    await plain.login(u.email, u.password);
    await plain.stepUp(u.password);
    expect((await plain.call('post', '/settings/passkeys/test-connection', { base_url: null })).status).toBe(403);
    const before = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'passkeys_test_connection' AND entity_id = 'security.passkeys'`);
    const r = await admin.api.call('post', '/settings/passkeys/test-connection', { base_url: null });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, reason: 'base_url_missing' });
    const audit = await db.query(`SELECT after FROM audit_log WHERE action = 'passkeys_test_connection' AND entity_id = 'security.passkeys' ORDER BY id DESC LIMIT 1`);
    const after = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'passkeys_test_connection' AND entity_id = 'security.passkeys'`);
    expect(after.rows[0].n).toBe(before.rows[0].n + 1);
    expect(audit.rows[0].after).toMatchObject({ ok: false, reason: 'base_url_missing', base_url: null });
  });
});
