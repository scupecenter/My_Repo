import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings } from './settings.js';
import {
  CALL_ENDPOINTS, CALL_TOKEN_MAX_ATTEMPTS, callRouteFor, callTokenRetryDelayMs,
  callsSurfaceOn, mayJoinCall, shouldRetryTokenFetch, tokenRules, videoCallsOn,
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
  assert.deepEqual(Object.keys(CALL_ENDPOINTS).sort(), ['end', 'features', 'live', 'start', 'state', 'token']);
});
