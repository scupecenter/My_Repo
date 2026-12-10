import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SITECONNECT_SETTINGS, resolveSiteConnectSettings } from './settings.js';
import { CALL_ENDPOINTS, callRouteFor, callsSurfaceOn, mayJoinCall, tokenRules } from './calls.js';
import { idsOnlyPayload } from './push.js';

const ON = resolveSiteConnectSettings({ enabled: true, connect: { callsEnabled: true } });

test('calls: the surface shows only enabled, un-killed and switched on', () => {
  assert.equal(callsSurfaceOn(ON), true);
  assert.equal(callsSurfaceOn({ ...ON, enabled: false }), false);
  assert.equal(callsSurfaceOn({ ...ON, killSwitch: true }), false);
  assert.equal(callsSurfaceOn(resolveSiteConnectSettings({ enabled: true, connect: { callsEnabled: false } })), false);
  // the settings contract anticipates calls: once the app itself is on, the Connect calls switch defaults on
  assert.equal(DEFAULT_SITECONNECT_SETTINGS.connect.callsEnabled, true);
});

test('calls: joining is online-only and gated in order', () => {
  assert.deepEqual(mayJoinCall(ON, true), { ok: true });
  assert.deepEqual(mayJoinCall(ON, false), { ok: false, reason: 'offline' });
  assert.deepEqual(mayJoinCall({ ...ON, enabled: false }, true), { ok: false, reason: 'disabled' });
  assert.deepEqual(mayJoinCall({ ...ON, killSwitch: true }, true), { ok: false, reason: 'killed' });
  assert.deepEqual(mayJoinCall(resolveSiteConnectSettings({ enabled: true, connect: { callsEnabled: false } }), true), { ok: false, reason: 'calls_off' });
});

test('calls: the token lives in memory only and honours the server TTL', () => {
  const rules = tokenRules(true);
  assert.equal(rules.storage, 'memory');
  assert.equal(rules.honorTtlSeconds, true);
  assert.equal(tokenRules(false).videoAllowed, false);
});

test('calls: an incoming-call push payload stays IDs-only and deep-links the call', () => {
  const p = idsOnlyPayload({ type: 'call_incoming', entityId: 'c1', routeId: callRouteFor('c1') });
  assert.deepEqual(p, { type: 'call_incoming', entityId: 'c1', routeId: 'connect/calls/c1' });
  assert.equal(idsOnlyPayload({ type: 'call_incoming', entityId: 'c1', routeId: 'connect/calls/c1', title: 'leak' }), null);
});

test('calls: the consumed endpoints are the 8064 set, no second copy', () => {
  assert.deepEqual(Object.keys(CALL_ENDPOINTS).sort(), ['end', 'features', 'live', 'start', 'state', 'token']);
});
