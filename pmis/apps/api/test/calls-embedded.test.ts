import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CALL_ACTIVATION_TEST_TTL_MS, CALL_TEST_MAX_ATTEMPTS, CallsService, callsActivationError, callTestRetryDelayMs, cloudCallUrlError, livekitHttpBase, mintCallAdminToken, mintCallToken, shouldRetryCallTest, turnCredential, verifyLiveKitWebhook } from '../src/calls/calls.service';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import {
  buildAllocateRequest, buildRefreshRequest, parseStunResponse, parseTurnUrl,
  turnLongTermKey,
} from '../src/calls/turn-probe';
import { applyCallsWebhookMapping } from '../src/calls/calls.service';
import { CONNECTOR_TEMPLATES, connectorTemplate } from '../src/integrations/framework/connector-templates';
import { REPORTS, reportByKey, sourceKindOf } from '../src/reports/report-catalogue';

const payloadOf = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString('utf8'));

describe('embedded LiveKit calls (99953)', () => {
  it('mints a room token with the roomJoin grant, signed with the server secret', () => {
    const jwt = mintCallToken('sham-key', 'server-secret', 'call_abc', 'user-1', 'Ahmed');
    const [header, payload, sig] = jwt.split('.');
    expect(sig).toBe(createHmac('sha256', 'server-secret').update(`${header}.${payload}`).digest('base64url'));
    expect(payloadOf(jwt)).toMatchObject({ iss: 'sham-key', sub: 'user-1', video: { roomJoin: true, room: 'call_abc' } });
  });

  it('mints the admin token the connection test presents to RoomService/ListRooms', () => {
    const jwt = mintCallAdminToken('sham-key', 'server-secret');
    expect(payloadOf(jwt)).toMatchObject({ iss: 'sham-key', video: { roomList: true } });
    // A wrong secret produces a different signature: LiveKit refuses it, which the test reports clearly.
    const wrong = mintCallAdminToken('sham-key', 'wrong-secret');
    expect(wrong.split('.')[2]).not.toBe(jwt.split('.')[2]);
  });

  it('derives coturn REST credentials: expiry username, HMAC-SHA1 credential', () => {
    const { username, credential } = turnCredential('turn-secret', 'user-1', 900);
    const [expiry, identity] = username.split(':');
    expect(identity).toBe('user-1');
    expect(Number(expiry)).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(credential).toBe(createHmac('sha1', 'turn-secret').update(username).digest('base64'));
  });

  it('maps the signaling address to the server-API base', () => {
    expect(livekitHttpBase('wss://example.org/livekit')).toBe('https://example.org/livekit');
    expect(livekitHttpBase('ws://livekit:7880/')).toBe('http://livekit:7880');
  });

  it('retries the connection test on transient failures only, with backoff', () => {
    expect(CALL_TEST_MAX_ATTEMPTS).toBe(3);
    expect(shouldRetryCallTest(1, null)).toBe(true);
    expect(shouldRetryCallTest(1, 408)).toBe(true);
    expect(shouldRetryCallTest(2, 429)).toBe(true);
    expect(shouldRetryCallTest(1, 502)).toBe(true);
    expect(shouldRetryCallTest(2, 503)).toBe(true);
    // a refused key pair is reported at once, never retried
    expect(shouldRetryCallTest(1, 401)).toBe(false);
    expect(shouldRetryCallTest(1, 403)).toBe(false);
    expect(shouldRetryCallTest(1, 404)).toBe(false);
    expect(shouldRetryCallTest(3, null)).toBe(false);
    expect(shouldRetryCallTest(3, 503)).toBe(false);
    expect(callTestRetryDelayMs(1)).toBe(400);
    expect(callTestRetryDelayMs(2)).toBe(800);
    expect(callTestRetryDelayMs(9)).toBe(2000);
  });
});

const ENC_HEX = '11'.repeat(32);
const sealed = () => encryptSecret(parseEncKey(ENC_HEX)!, 'calls:server', Buffer.from('cloud-secret', 'utf8'));

function svcWith(cfg: Record<string, unknown>) {
  const door = {
    rawDoorR: async () => ({ mode: 'cloud', url: cfg.url, api_key: 'k', has_secret: true, version: 2, health: { status: 'unknown' } }),
    ownTransactionDoorR: async () => cfg,
  };
  const svc = new CallsService(door as never, { require: async () => undefined } as never,
    { totpEncKey: ENC_HEX, livekitEmbedded: null } as never);
  return svc;
}
const AUTH = { user: { id: 'u1', displayName: 'Admin' } } as never;

describe('cloud endpoint pinning / SSRF (item 27)', () => {
  it('refuses internal, private, metadata and clear-text addresses (negative)', () => {
    for (const bad of [
      'wss://127.0.0.1:7880', 'wss://10.0.0.5', 'wss://172.16.1.1', 'wss://192.168.1.10',
      'wss://169.254.169.254', 'wss://[::1]', 'wss://[fd00::1]', 'wss://[fe80::1]',
      'wss://[::ffff:127.0.0.1]', 'wss://localhost:7880', 'wss://livekit.internal',
      'wss://nas.local', 'ws://calls.example.com', 'http://calls.example.com',
      'wss://user:pass@calls.example.com', 'wss://calls.example.com/?x=1', 'not-a-url',
    ]) expect(cloudCallUrlError(bad), bad).not.toBeNull();
  });

  it('accepts a public wss address (positive)', () => {
    expect(cloudCallUrlError('wss://calls.example.com')).toBeNull();
    expect(cloudCallUrlError('wss://203.0.114.10:7880')).toBeNull();
    expect(cloudCallUrlError('https://livekit.example.org/rtc')).toBeNull();
  });

  it('setConfig refuses a private address before any write', async () => {
    const svc = svcWith({ mode: 'cloud', url: '', api_key: '', secret_enc: null });
    let dnsChecked = false;
    svc.checkPinned = async () => { dnsChecked = true; return null; };
    await expect(svc.setConfig(AUTH, undefined, { reason: 'point at metadata', url: 'wss://169.254.169.254' }))
      .rejects.toThrow();
    expect(dnsChecked).toBe(false);
  });

  it('setConfig refuses a public name whose DNS answers inward (rebinding at save)', async () => {
    const svc = svcWith({ mode: 'cloud', url: '', api_key: '', secret_enc: null });
    svc.checkPinned = async () => 'address not allowed';
    await expect(svc.setConfig(AUTH, undefined, { reason: 'rebinding name', url: 'wss://calls.example.com' }))
      .rejects.toThrow();
  });

  it('testConfig never sends the admin token to a non-public resolution', async () => {
    const svc = svcWith({ mode: 'cloud', url: 'wss://calls.example.com', api_key: 'k', secret_enc: sealed() });
    svc.resolvePinned = async () => ({ error: 'address not allowed' });
    let sent = false;
    svc.requestPinned = async () => { sent = true; return { status: 200, body: Buffer.from('{}'), headers: {} }; };
    const r = await svc.testConfig(AUTH, { reason: 'test the connection' });
    expect(r.ok).toBe(false);
    expect(String(r.detail)).toContain('admin token was not sent');
    expect(sent).toBe(false);
  });

  it('testConfig presents the admin token only to the pinned public endpoint (positive)', async () => {
    const svc = svcWith({ mode: 'cloud', url: 'wss://calls.example.com', api_key: 'k', secret_enc: sealed() });
    const target = { url: new URL('https://calls.example.com/twirp/livekit.RoomService/ListRooms'), host: 'calls.example.com', addresses: [{ address: '203.0.114.10', family: 4 as const }] };
    svc.resolvePinned = async () => ({ target });
    let seen: { host: string; auth: string } | null = null;
    svc.requestPinned = async (t, opts) => {
      seen = { host: t.host, auth: opts.headers.authorization ?? '' };
      return { status: 200, body: Buffer.from('{"rooms":[]}'), headers: {} };
    };
    const r = await svc.testConfig(AUTH, { reason: 'test the connection' });
    expect(r.ok).toBe(true);
    expect(seen!.host).toBe('calls.example.com');
    expect(seen!.auth).toMatch(/^Bearer /);
    expect(seen!.auth).not.toContain('cloud-secret');
  });

  it('testConfig never follows a redirect with the admin token', async () => {
    const svc = svcWith({ mode: 'cloud', url: 'wss://calls.example.com', api_key: 'k', secret_enc: sealed() });
    svc.resolvePinned = async () => ({ target: { url: new URL('https://calls.example.com/x'), host: 'calls.example.com', addresses: [{ address: '203.0.114.10', family: 4 as const }] } });
    let calls = 0;
    svc.requestPinned = async () => { calls++; return { status: 302, body: Buffer.alloc(0), headers: { location: 'https://169.254.169.254/' } }; };
    const r = await svc.testConfig(AUTH, { reason: 'test the connection' });
    expect(r.ok).toBe(false);
    expect(String(r.detail)).toContain('redirect');
    expect(calls).toBe(1);
  });
});

describe('calls activation gate (point 35/42)', () => {
  const now = Date.parse('2026-12-27T10:00:00Z');
  it('refuses enabling without a successful test, after a failed test, and with a stale test (negative)', () => {
    expect(callsActivationError(null, now)).toContain('before enabling calls');
    expect(callsActivationError({ status: 'unknown', last_test_at: null, last_test_ok: null }, now)).toContain('before enabling calls');
    expect(callsActivationError({ status: 'failing', last_test_at: new Date(now).toISOString(), last_test_ok: false }, now)).toContain('before enabling calls');
    const stale = new Date(now - CALL_ACTIVATION_TEST_TTL_MS - 1000).toISOString();
    expect(callsActivationError({ status: 'healthy', last_test_at: stale, last_test_ok: true }, now)).toContain('test again');
    expect(callsActivationError({ status: 'healthy', last_test_at: 'not-a-date', last_test_ok: true }, now)).toContain('test again');
  });
  it('allows enabling only with a fresh healthy test (positive)', () => {
    const fresh = new Date(now - 60_000).toISOString();
    expect(callsActivationError({ status: 'healthy', last_test_at: fresh, last_test_ok: true }, now)).toBeNull();
  });
});

describe('activation-only calls: zero env/installer, fingerprint test, TURN from Settings (999569)', () => {
  it('fingerprint binds url, key, secret hash and TURN values; any change breaks the proof', async () => {
    const { callsConfigFingerprint, secretHash, turnUrlError } = await import('../src/calls/calls.service');
    const base = { url: 'wss://calls.example.com', apiKey: 'k', secretHash: secretHash('s1'), turnUrl: 'turn:turn.example.com:3478', turnSecretHash: secretHash('t1') };
    const fp = callsConfigFingerprint(base);
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(callsConfigFingerprint({ ...base, secretHash: secretHash('s2') })).not.toBe(fp);
    expect(callsConfigFingerprint({ ...base, turnUrl: '' })).not.toBe(fp);
    expect(callsConfigFingerprint({ ...base, url: 'wss://other.example.com' })).not.toBe(fp);
    const now = Date.now();
    const health = { status: 'healthy', last_test_at: new Date(now).toISOString(), last_test_ok: true, fingerprint: fp };
    expect(callsActivationError(health, now, fp)).toBeNull();
    expect(callsActivationError(health, now, 'different')).toContain('changed since the last successful test');
    expect(turnUrlError('turn:turn.example.com:3478')).toBeNull();
    expect(turnUrlError('turns:turn.example.com:5349')).toBeNull();
    expect(turnUrlError('turn:turn.example.com:3478?transport=udp')).toBeNull();
    expect(turnUrlError('turns:turn.example.com:5349?transport=tcp')).toBeNull();
    expect(turnUrlError('turn:[2606:4700:4700::1111]:3478')).toBeNull();
    expect(turnUrlError('turn:127.0.0.1:3478')).not.toBeNull();
    expect(turnUrlError('turn:10.0.0.5:3478')).not.toBeNull();
    expect(turnUrlError('turn:[::1]:3478')).not.toBeNull();
    expect(turnUrlError('turn:localhost:3478')).not.toBeNull();
    expect(turnUrlError('turn:user:pass@turn.example.com:3478')).not.toBeNull();
    expect(turnUrlError('turn:turn.example.com:99999')).not.toBeNull();
    expect(turnUrlError('turn:turn.example.com:3478?transport=sctp')).not.toBeNull();
    expect(turnUrlError('turn:turn.example.com:3478#frag')).not.toBeNull();
    expect(turnUrlError('https://turn.example.com')).not.toBeNull();
    expect(turnUrlError('')).toBeNull();
  });

  it('testConfig tests draft values from the screen and records the fingerprint proof', async () => {
    const svc = svcWith({ mode: 'cloud', url: '', api_key: '', secret_enc: null });
    svc.resolvePinned = async () => ({ target: { url: new URL('https://draft.example.com/x'), host: 'draft.example.com', addresses: [{ address: '203.0.114.10', family: 4 as const }] } });
    svc.requestPinned = async () => ({ status: 200, body: Buffer.from('{"rooms":[]}'), headers: {} });
    svc.probeTurn = async () => ({ ok: true, detail: 'TURN allocation proved', relayed: null });
    const r = await svc.testConfig(AUTH, { reason: 'test draft', url: 'wss://draft.example.com', api_key: 'dk', secret: 'ds', turn_url: 'turn:turn.example.com:3478', turn_secret: 'ts' });
    expect(r.ok).toBe(true);
    expect(String(r.fingerprint)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(r)).not.toContain('ds');
  });

  it('migration 999569 removes embedded mode, wipes on delete and emits through the one outbox', async () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021403_calls_activation_only', 'migration.sql'), 'utf8');
    expect(sql).toContain("CHECK (mode = 'cloud')");
    expect(sql).toContain('automation_event_outbox');
    expect(sql).toContain('calls_config_deleted');
    expect(sql).toContain('last_test_fingerprint');
    expect(sql).not.toContain('LIVEKIT_EMBEDDED');
    expect(sql).not.toContain('connect_call_deliveries');
    expect(sql).toContain('call_invite_deliver');
  });

  it('migration 99956 delivers invitations with no parallel queue table', async () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021404_calls_delivery_log', 'migration.sql'), 'utf8');
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).not.toContain('connect_call_deliveries');
    expect(sql).not.toContain('call_delivery_drain');
    expect(sql).toContain('INSERT INTO public.notifications');
    expect(sql).toContain('automation_event_outbox');
    expect(sql).toContain('call_invite_deliver');
  });
});

describe('LiveKit webhook + screen share (9995691)', () => {
  const body = Buffer.from(JSON.stringify({ id: 'EV_1', event: 'room_finished', room: { name: 'call_abc' } }), 'utf8');
  const sign = (secret: string, iss: string, exp: number, digestBody: Buffer) => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const pl = Buffer.from(JSON.stringify({ iss, exp, sha256: createHash('sha256').update(digestBody).digest('base64') })).toString('base64url');
    return `${h}.${pl}.${createHmac('sha256', secret).update(`${h}.${pl}`).digest('base64url')}`;
  };
  const now = Math.floor(Date.now() / 1000);
  it('accepts a correctly signed delivery and returns IDs only', () => {
    expect(verifyLiveKitWebhook(sign('s3cret', 'key1', now + 300, body), body, 'key1', 's3cret', now))
      .toEqual({ id: 'EV_1', event: 'room_finished', room: 'call_abc', identity: null, egressId: null });
  });
  it('refuses a wrong secret, a tampered body, a foreign issuer and an expired token', () => {
    expect(verifyLiveKitWebhook(sign('wrong', 'key1', now + 300, body), body, 'key1', 's3cret', now)).toBeNull();
    expect(verifyLiveKitWebhook(sign('s3cret', 'key1', now + 300, body), Buffer.from('{}'), 'key1', 's3cret', now)).toBeNull();
    expect(verifyLiveKitWebhook(sign('s3cret', 'other', now + 300, body), body, 'key1', 's3cret', now)).toBeNull();
    expect(verifyLiveKitWebhook(sign('s3cret', 'key1', now - 1, body), body, 'key1', 's3cret', now)).toBeNull();
    expect(verifyLiveKitWebhook(undefined, body, 'key1', 's3cret', now)).toBeNull();
  });
  it('carries the screen_share publish source only when the admin enabled it', () => {
    const off = payloadOf(mintCallToken('k', 's', 'call_abc', 'u1', 'A'));
    expect(off.video.canPublishSources).toEqual(['camera', 'microphone']);
    const on = payloadOf(mintCallToken('k', 's', 'call_abc', 'u1', 'A', 900, true));
    expect(on.video.canPublishSources).toContain('screen_share');
  });
});

describe('Report Center calls surface (9995692, packages 35/42 point 9)', () => {
  it('offers the two dedicated Connect reports through the calls source', () => {
    const calls = reportByKey('calls_activity');
    const turn = reportByKey('turn_delivery');
    expect(calls).toMatchObject({ source: 'calls', group: 'connect' });
    expect(turn).toMatchObject({ source: 'calls', group: 'connect' });
    expect(sourceKindOf(calls!)).toBe('calls');
    expect(REPORTS.filter((r) => r.source === 'calls')).toHaveLength(2);
    expect(calls!.title_ar).not.toBe('');
    expect(turn!.title_ar).not.toBe('');
  });
});

describe('TURN live allocation probe + catalog + webhook mapping (FINAL-AUDIT-60, 35/42)', () => {
  it('catalog carries LiveKit and a separate TURN/coturn entry, OFF-shaped', () => {
    const livekit = connectorTemplate('livekit');
    expect(livekit?.required_config).toEqual(['url', 'api_key']);
    expect(livekit?.secret_fields).toContain('turn_secret');
    expect(livekit?.smoke_checks).toContain('turn_allocation');
    const turn = connectorTemplate('turn_coturn');
    expect(turn?.required_config).toEqual(['turn_url']);
    expect(turn?.config_defaults.enabled).toBe(false);
    expect(CONNECTOR_TEMPLATES.filter((t) => t.key === 'turn_coturn')).toHaveLength(1);
  });
  it('parses turn/turns targets with transport and default ports', () => {
    expect(parseTurnUrl('turn:turn.example.com:3478?transport=udp'))
      .toEqual({ scheme: 'turn', host: 'turn.example.com', port: 3478, transport: 'udp' });
    expect(parseTurnUrl('turns:turn.example.com'))
      .toEqual({ scheme: 'turns', host: 'turn.example.com', port: 5349, transport: 'tcp' });
    expect(parseTurnUrl('https://turn.example.com')).toBeNull();
  });
  it('builds an authenticated Allocate whose MESSAGE-INTEGRITY verifies', () => {
    const key = turnLongTermKey('9999999999:probe', 'example.com', 'credential');
    const req = buildAllocateRequest(Buffer.alloc(12, 7), {
      username: '9999999999:probe', realm: 'example.com', nonce: 'nonce-1', key,
    });
    expect(req.readUInt16BE(0)).toBe(0x0003);
    expect(req.readUInt32BE(4)).toBe(0x2112a442);
    const parsed = parseStunResponse(req, key);
    expect(parsed?.integrityOk).toBe(true);
    expect(parsed?.attrs.get(0x0019)?.[0]).toBe(17);
    const refresh = buildRefreshRequest(Buffer.alloc(12, 9), {
      username: '9999999999:probe', realm: 'example.com', nonce: 'nonce-1', key,
    });
    expect(refresh.readUInt16BE(0)).toBe(0x0004);
    expect(parseStunResponse(refresh, key)?.integrityOk).toBe(true);
  });
  it('webhook field mapping honours source_wins/local_wins/reject', () => {
    const standard = { id: 'EV_1', event: 'room_finished', room: 'call_abc', identity: null, egressId: null };
    const body = { vendor: { room: 'vendor_room' } };
    const mapping = { fields: { room: 'vendor.room' } };
    expect(applyCallsWebhookMapping(standard, body, mapping)?.room).toBe('vendor_room');
    expect(applyCallsWebhookMapping(standard, body,
      { ...mapping, conflict_policy: 'local_wins' })?.room).toBe('call_abc');
    expect(applyCallsWebhookMapping(standard, body,
      { ...mapping, conflict_policy: 'reject' })).toBeNull();
  });
});
