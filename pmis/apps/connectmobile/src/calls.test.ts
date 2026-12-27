import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings } from './settings.js';
import {
  CALL_ENDPOINTS, CALL_TOKEN_MAX_ATTEMPTS, callRouteFor, callTokenRetryDelayMs,
  callsSurfaceOn, mayJoinCall, recordingControlOn, screenShareOn, shouldRetryTokenFetch, tokenRules, videoCallsOn,
} from './calls.js';
import { idsOnlyPayload } from './push.js';

const ON = resolveConnectMobileSettings({ enabled: true, connect: { callsEnabled: true, videoCallsEnabled: true } });

test('calls: both mobile call switches are OFF by default', () => {
  assert.equal(DEFAULT_CONNECT_MOBILE_SETTINGS.connect.callsEnabled, false);
  assert.equal(DEFAULT_CONNECT_MOBILE_SETTINGS.connect.videoCallsEnabled, false);
  const d = resolveConnectMobileSettings(null);
  assert.equal(d.connect.callsEnabled, false);
  assert.equal(d.connect.videoCallsEnabled, false);
});

test('calls: the surface shows only enabled, un-killed and switched on', () => {
  assert.equal(callsSurfaceOn(ON), true);
  assert.equal(callsSurfaceOn({ ...ON, enabled: false }), false);
  assert.equal(callsSurfaceOn({ ...ON, killSwitch: true }), false);
  assert.equal(callsSurfaceOn(resolveConnectMobileSettings({ enabled: true, connect: { callsEnabled: false } })), false);
  assert.equal(videoCallsOn(ON), true);
  assert.equal(videoCallsOn(resolveConnectMobileSettings({ enabled: true, connect: { callsEnabled: true, videoCallsEnabled: false } })), false);
  assert.equal(videoCallsOn(resolveConnectMobileSettings({ enabled: true, connect: { callsEnabled: false, videoCallsEnabled: true } })), false);
});

test('calls: joining is online-only and gated in order', () => {
  assert.deepEqual(mayJoinCall(ON, true), { ok: true });
  assert.deepEqual(mayJoinCall(ON, false), { ok: false, reason: 'offline' });
  assert.deepEqual(mayJoinCall({ ...ON, enabled: false }, true), { ok: false, reason: 'disabled' });
  assert.deepEqual(mayJoinCall({ ...ON, killSwitch: true }, true), { ok: false, reason: 'killed' });
  assert.deepEqual(mayJoinCall(resolveConnectMobileSettings({ enabled: true, connect: { callsEnabled: false } }), true), { ok: false, reason: 'calls_off' });
});

test('calls: the token lives in memory only and honours the server TTL', () => {
  const rules = tokenRules(true);
  assert.equal(rules.storage, 'memory');
  assert.equal(rules.honorTtlSeconds, true);
  assert.equal(tokenRules(false).videoAllowed, false);
});

test('calls: token fetch retries transient failures only, with backoff', () => {
  assert.equal(CALL_TOKEN_MAX_ATTEMPTS, 3);
  // network failure (no status), timeout, rate limit and server errors retry
  assert.equal(shouldRetryTokenFetch(1, null), true);
  assert.equal(shouldRetryTokenFetch(1, 408), true);
  assert.equal(shouldRetryTokenFetch(2, 429), true);
  assert.equal(shouldRetryTokenFetch(1, 502), true);
  assert.equal(shouldRetryTokenFetch(2, 503), true);
  // refusals that will not change by asking again never retry
  assert.equal(shouldRetryTokenFetch(1, 401), false);
  assert.equal(shouldRetryTokenFetch(1, 403), false);
  assert.equal(shouldRetryTokenFetch(1, 404), false);
  assert.equal(shouldRetryTokenFetch(1, 409), false);
  // the attempt budget is hard: the third try is the last
  assert.equal(shouldRetryTokenFetch(3, null), false);
  assert.equal(shouldRetryTokenFetch(3, 503), false);
  assert.equal(callTokenRetryDelayMs(1), 400);
  assert.equal(callTokenRetryDelayMs(2), 800);
  assert.equal(callTokenRetryDelayMs(9), 2000);
});

test('calls: an incoming-call push payload stays IDs-only and deep-links the call', () => {
  const p = idsOnlyPayload({ type: 'call_incoming', entityId: 'c1', routeId: callRouteFor('c1') });
  assert.deepEqual(p, { type: 'call_incoming', entityId: 'c1', routeId: 'connect/calls/c1' });
  assert.equal(idsOnlyPayload({ type: 'call_incoming', entityId: 'c1', routeId: 'connect/calls/c1', title: 'leak' }), null);
});

test('calls: the consumed endpoints are the 8064 set, no second copy', () => {
  assert.deepEqual(Object.keys(CALL_ENDPOINTS).sort(), ['egress', 'end', 'features', 'live', 'start', 'state', 'token']);
});

import { ConnectCallsClient, CallClientError, type CallTransport } from './calls.js';

function fakeClient(handler: (path: string, n: number) => { status: number; body: unknown }, settings = ON) {
  const seen: { method: string; path: string; auth: string; body: unknown }[] = [];
  let n = 0;
  const transport: CallTransport = async (req) => {
    n++;
    seen.push({ method: req.method, path: req.path, auth: req.headers.authorization ?? '', body: req.body });
    return handler(req.path, n);
  };
  const connected: unknown[] = [];
  const client = new ConnectCallsClient({
    baseUrl: 'https://pmis.example.com/api',
    settings: () => settings,
    online: () => true,
    accessToken: async () => 'session-token',
    transport,
    connector: { connect: async (g, o) => { connected.push({ g, o }); }, disconnect: async () => undefined },
    sleep: async () => undefined,
  });
  return { client, seen, connected };
}
const grantBody = { token: 'room-jwt', url: 'wss://calls.example.com', room: 'call_x', ttl_seconds: 900, ice_servers: [] };

test('client: start + join are wired to the real endpoints and the room connector', async () => {
  const { client, seen, connected } = fakeClient((path) =>
    path === '/calls' ? { status: 200, body: { id: 'c1', live: true } } : { status: 200, body: grantBody });
  const started = await client.start('direct', 't1');
  assert.equal(started.id, 'c1');
  const grant = await client.join('c1');
  assert.equal(grant.url, 'wss://calls.example.com');
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), ['POST /calls', 'POST /calls/c1/token']);
  assert.equal(seen[0]!.auth, 'Bearer session-token');
  assert.deepEqual(seen[0]!.body, { kind: 'direct', ref_id: 't1' });
  assert.equal(connected.length, 1);
  assert.equal((connected[0] as { o: { video: boolean } }).o.video, true);
});

test('client: concurrent joins dedupe to one token fetch; the cache honours the TTL', async () => {
  const { client, seen } = fakeClient(() => ({ status: 200, body: grantBody }));
  const [a, b] = await Promise.all([client.token('c1'), client.token('c1')]);
  assert.equal(a, b);
  await client.token('c1');
  assert.equal(seen.length, 1);
});

test('client: transient token failures retry, then dead-letter in the log with zero secrets', async () => {
  const { client, seen } = fakeClient(() => ({ status: 503, body: { detail: 'down' } }));
  await assert.rejects(client.token('c1'), (e: unknown) => e instanceof CallClientError && e.status === 503);
  assert.equal(seen.length, 3);
  const log = client.deliveryLog();
  assert.deepEqual(log.map((l) => l.outcome), ['retry', 'retry', 'dead_letter']);
  const text = JSON.stringify(log);
  assert.equal(text.includes('session-token'), false);
  assert.equal(text.includes('room-jwt'), false);
  assert.equal(text.includes('call_x'), false);
});

test('client: a refusal is never retried and the gates stay shut while OFF/offline', async () => {
  const { client, seen } = fakeClient(() => ({ status: 403, body: {} }));
  await assert.rejects(client.token('c1'), (e: unknown) => e instanceof CallClientError && e.status === 403);
  assert.equal(seen.length, 1);
  const off = fakeClient(() => ({ status: 200, body: grantBody }), resolveConnectMobileSettings(null));
  await assert.rejects(off.client.start('direct', 't1'), (e: unknown) => e instanceof CallClientError);
  assert.equal(off.seen.length, 0);
});

test('client: a clear-text or credentialled base URL is refused', () => {
  const base = { settings: () => ON, online: () => true, accessToken: async () => 'x', transport: async () => ({ status: 200, body: {} }) };
  assert.throws(() => new ConnectCallsClient({ ...base, baseUrl: 'http://pmis.example.com' }), CallClientError);
  assert.throws(() => new ConnectCallsClient({ ...base, baseUrl: 'https://u:p@pmis.example.com' }), CallClientError);
});

test('screen share and recording controls follow the server switches, OFF by default (9995691)', () => {
  assert.equal(screenShareOn(ON, true), true);
  assert.equal(screenShareOn(ON, false), false);
  assert.equal(recordingControlOn(ON, true, true), true);
  assert.equal(recordingControlOn(ON, true, false), false);
  assert.equal(recordingControlOn(ON, false, true), false);
});
