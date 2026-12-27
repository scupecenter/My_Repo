import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NATIVE_CALL_FRAMEWORK, NATIVE_CALL_RING_TIMEOUT_SECONDS, callKitProviderConfig,
  connectionServiceAccount, describeNativeCall, nativeCallConnected, nativeCallEffect,
  nativeCallTransition, nativeCallUuid, parseNativeCallWake,
} from './native-calls.js';

const CALL = '123e4567-e89b-42d3-a456-426614174000';

test('native calls: iOS is CallKit and Android is ConnectionService, no second wrapper', () => {
  assert.match(NATIVE_CALL_FRAMEWORK.ios, /CallKit/);
  assert.match(NATIVE_CALL_FRAMEWORK.android, /ConnectionService/);
});

test('native calls: the wake is IDs only; content smuggling is refused whole', () => {
  assert.deepEqual(
    parseNativeCallWake({ type: 'call_incoming', call_id: CALL, route_id: `connect/calls/${CALL}` }),
    { type: 'call_incoming', call_id: CALL, route_id: `connect/calls/${CALL}` },
  );
  for (const bad of [
    null, 'x', {}, { type: 'call_incoming', call_id: 'nope', route_id: 'connect/calls/nope' },
    { type: 'call_incoming', call_id: CALL, route_id: 'connect/calls/other' },
    { type: 'call_incoming', call_id: CALL, route_id: `connect/calls/${CALL}`, title: 'Alice' },
    { type: 'call_incoming', call_id: CALL, route_id: `connect/calls/${CALL}`, room: 'call_x' },
    { type: 'call_incoming', call_id: CALL, route_id: `connect/calls/${CALL}`, token: 'secret' },
    { type: 'message', call_id: CALL, route_id: `connect/calls/${CALL}` },
  ]) assert.equal(parseNativeCallWake(bad), null);
});

test('native calls: the system UUID is stable per ledger call (replay rings once)', () => {
  assert.equal(nativeCallUuid(CALL), nativeCallUuid(CALL));
  assert.match(nativeCallUuid(CALL), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(nativeCallUuid(CALL), nativeCallUuid('123e4567-e89b-42d3-a456-426614174001'));
  assert.throws(() => nativeCallUuid('not-a-uuid'));
});

test('native calls: the descriptor never names the caller from the wake', () => {
  const d = describeNativeCall({ callId: CALL, surface: 'direct', video: false });
  assert.equal(d.displayName, 'Connect call');
  assert.equal(d.route, `connect/calls/${CALL}`);
  assert.equal(describeNativeCall({ callId: CALL, surface: 'meeting', video: true, callerName: '  Alice  ' }).displayName, 'Alice');
});

test('native calls: CallKit and ConnectionService configs follow the video switch', () => {
  assert.equal(callKitProviderConfig(true).supportsVideo, true);
  assert.equal(callKitProviderConfig(false).supportsVideo, false);
  assert.equal(callKitProviderConfig(true).includesCallsInRecents, false);
  assert.equal(callKitProviderConfig(true).maximumCallGroups, 1);
  assert.equal(connectionServiceAccount(true).videoState, 'bidirectional');
  assert.equal(connectionServiceAccount(false).videoState, 'audio_only');
  assert.ok(connectionServiceAccount(false).capabilities.includes('self_managed'));
});

test('native calls: one state machine; ended accepts nothing', () => {
  assert.deepEqual(nativeCallTransition('ringing', 'answer'), { ok: true, state: 'connecting' });
  assert.deepEqual(nativeCallTransition('ringing', 'decline'), { ok: true, state: 'ended' });
  assert.deepEqual(nativeCallConnected('connecting'), { ok: true, state: 'active' });
  assert.deepEqual(nativeCallTransition('active', 'hold'), { ok: true, state: 'held' });
  assert.deepEqual(nativeCallTransition('held', 'unhold'), { ok: true, state: 'active' });
  assert.deepEqual(nativeCallTransition('active', 'mute'), { ok: true, state: 'active' });
  assert.equal(nativeCallTransition('ringing', 'hold').ok, false);
  assert.equal(nativeCallTransition('ringing', 'mute').ok, false);
  assert.deepEqual(nativeCallTransition('ended', 'answer'), { ok: false, reason: 'already_ended' });
  assert.deepEqual(nativeCallConnected('ringing'), { ok: false, reason: 'illegal_transition' });
});

test('native calls: effects go through the one join/end doors', () => {
  assert.equal(nativeCallEffect('answer'), 'join_room');
  assert.equal(nativeCallEffect('decline'), 'end_ledger_call');
  assert.equal(nativeCallEffect('end'), 'end_ledger_call');
  assert.equal(nativeCallEffect('mute'), 'mirror_to_room');
  assert.equal(NATIVE_CALL_RING_TIMEOUT_SECONDS, 45);
});
