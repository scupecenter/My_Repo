import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  NATIVE_CALL_RING_TIMEOUT_SECONDS, describeNativeCall, nativeCallConnected, nativeCallEffect,
  nativeCallTransition, nativeCallUuid, parseNativeCallWake,
  type NativeCallAction, type NativeCallState,
} from '../../../connectmobile/src/native-calls';

export { nativeCallUuid };

/**
 * Native call UI bridge (packages 35 LiveKit / 42 TURN, point 9): the
 * Capacitor plugin `NativeCalls` is CallKit on iOS (CXProvider +
 * PushKit VoIP) and ConnectionService on Android (self-managed
 * Connection), implemented in apps/web/ios and apps/web/android. The
 * platform-neutral contract and state machine live in
 * apps/connectmobile/src/native-calls.ts; this module is the web-side
 * door the call screen uses. On the web every call reports
 * `supported: false` and the in-page call UI keeps working unchanged.
 *
 * The wake payload is IDs only (call id + route); the caller name is
 * fetched after auth and handed to `reportIncomingCall`, never taken
 * from the push. Answering in the system UI authorizes the room join;
 * declining/ending closes the ledger call through POST /calls/:id/end.
 */
export interface NativeCallsPlugin {
  /** Report an incoming call to CallKit / ConnectionService before any media joins. */
  reportIncomingCall(opts: { callId: string; uuid: string; displayName: string; video: boolean }): Promise<void>;
  /** Report an outgoing call started from the app. */
  startOutgoingCall(opts: { callId: string; uuid: string; displayName: string; video: boolean }): Promise<void>;
  /** Media joined: connecting -> active in the system UI. */
  reportConnected(opts: { uuid: string }): Promise<void>;
  /** End the system call (decline, hang up, ring timeout, remote end). */
  endCall(opts: { uuid: string; reason: 'declined' | 'ended' | 'timeout' | 'remote' | 'failed' }): Promise<void>;
  setMuted(opts: { uuid: string; muted: boolean }): Promise<void>;
  setHeld(opts: { uuid: string; held: boolean }): Promise<void>;
  addListener(
    event: 'nativeCallAction',
    cb: (e: { uuid: string; action: 'answer' | 'decline' | 'end' | 'mute' | 'unmute' | 'hold' | 'unhold' | 'audio_route' }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    event: 'nativeCallWake',
    cb: (e: { call_id: string; route_id: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    event: 'nativeCallVoipToken',
    cb: (e: { token: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NativeCalls = registerPlugin<NativeCallsPlugin>('NativeCalls');

export type NativeCallResult = { supported: true } | { supported: false; reason: string };

/** Injectable for unit/mock tests; production uses the Capacitor plugin. */
let pluginOverride: NativeCallsPlugin | null = null;
export function setNativeCallsPluginForTest(plugin: NativeCallsPlugin | null): void {
  pluginOverride = plugin;
}

function plugin(): NativeCallsPlugin | null {
  if (pluginOverride) return pluginOverride;
  return Capacitor.isNativePlatform() ? NativeCalls : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Per-system-call state, driven by the one connectmobile state machine. */
const nativeStates = new Map<string, NativeCallState>();
const ringTimers = new Map<string, ReturnType<typeof setTimeout>>();
function clearRingTimer(uuid: string): void {
  const t = ringTimers.get(uuid);
  if (t) { clearTimeout(t); ringTimers.delete(uuid); }
}

async function call(fn: (p: NativeCallsPlugin) => Promise<void>): Promise<NativeCallResult> {
  const p = plugin();
  if (!p) return { supported: false, reason: 'web' };
  try {
    await fn(p);
    return { supported: true };
  } catch {
    return { supported: false, reason: 'plugin-error' };
  }
}

export function reportIncomingNativeCall(opts: {
  callId: string; uuid: string; displayName: string; video: boolean;
}): Promise<NativeCallResult> {
  if (!UUID_RE.test(opts.callId) || !UUID_RE.test(opts.uuid)) {
    return Promise.resolve({ supported: false, reason: 'bad-id' });
  }
  const descriptor = describeNativeCall({ callId: opts.callId, surface: 'direct', video: opts.video, callerName: opts.displayName });
  nativeStates.set(opts.uuid, 'ringing');
  clearRingTimer(opts.uuid);
  ringTimers.set(opts.uuid, setTimeout(() => {
    if (nativeStates.get(opts.uuid) === 'ringing') void endNativeCall(opts.uuid, 'timeout');
  }, NATIVE_CALL_RING_TIMEOUT_SECONDS * 1000));
  return call((p) => p.reportIncomingCall({ ...opts, displayName: descriptor.displayName }));
}

export function startOutgoingNativeCall(opts: {
  callId: string; uuid: string; displayName: string; video: boolean;
}): Promise<NativeCallResult> {
  if (!UUID_RE.test(opts.callId) || !UUID_RE.test(opts.uuid)) {
    return Promise.resolve({ supported: false, reason: 'bad-id' });
  }
  const descriptor = describeNativeCall({ callId: opts.callId, surface: 'direct', video: opts.video, callerName: opts.displayName });
  nativeStates.set(opts.uuid, 'connecting');
  return call((p) => p.startOutgoingCall({ ...opts, displayName: descriptor.displayName }));
}

export function reportNativeCallConnected(uuid: string): Promise<NativeCallResult> {
  const cur = nativeStates.get(uuid);
  if (cur) {
    const next = nativeCallConnected(cur);
    if (!next.ok) return Promise.resolve({ supported: false, reason: next.reason });
    nativeStates.set(uuid, next.state);
    clearRingTimer(uuid);
  }
  return call((p) => p.reportConnected({ uuid }));
}

export function endNativeCall(
  uuid: string,
  reason: 'declined' | 'ended' | 'timeout' | 'remote' | 'failed',
): Promise<NativeCallResult> {
  nativeStates.set(uuid, 'ended');
  clearRingTimer(uuid);
  return call((p) => p.endCall({ uuid, reason }));
}

export function setNativeCallMuted(uuid: string, muted: boolean): Promise<NativeCallResult> {
  return call((p) => p.setMuted({ uuid, muted }));
}

export function setNativeCallHeld(uuid: string, held: boolean): Promise<NativeCallResult> {
  return call((p) => p.setHeld({ uuid, held }));
}

/** System-UI actions (answer/decline/end/mute/hold/route) for the call screen. */
export async function onNativeCallAction(
  cb: (e: { uuid: string; action: string }) => void,
): Promise<{ supported: boolean; remove: () => Promise<void> }> {
  const p = plugin();
  if (!p) return { supported: false, remove: async () => undefined };
  const handle = await p.addListener('nativeCallAction', (e) => {
    const cur = nativeStates.get(e.uuid);
    if (cur) {
      const next = nativeCallTransition(cur, e.action as NativeCallAction);
      if (!next.ok) return;
      nativeStates.set(e.uuid, next.state);
      if (nativeCallEffect(e.action as NativeCallAction) === 'end_ledger_call') clearRingTimer(e.uuid);
    }
    cb(e);
  });
  return { supported: true, remove: () => handle.remove() };
}

/** IDs-only VoIP wake (iOS PushKit): the plugin already reported the call
 * to CallKit synchronously; the app shell opens the call screen, where the
 * caller name is fetched after auth. A wake whose route does not match its
 * call id is dropped whole. */
export async function onNativeCallWake(
  cb: (callId: string) => void,
): Promise<{ supported: boolean; remove: () => Promise<void> }> {
  const p = plugin();
  if (!p) return { supported: false, remove: async () => undefined };
  const handle = await p.addListener('nativeCallWake', (e) => {
    const wake = parseNativeCallWake({ type: 'call_incoming', call_id: e.call_id, route_id: e.route_id });
    if (wake) cb(wake.call_id);
  });
  return { supported: true, remove: () => handle.remove() };
}

/** PushKit VoIP token for the device registry (POST
 * /connect-mobile/push/register); the shell registers it, never stores it. */
export async function onNativeCallVoipToken(
  cb: (token: string) => void,
): Promise<{ supported: boolean; remove: () => Promise<void> }> {
  const p = plugin();
  if (!p) return { supported: false, remove: async () => undefined };
  const handle = await p.addListener('nativeCallVoipToken', (e) => {
    if (typeof e.token === 'string' && /^[0-9a-f]{32,512}$/i.test(e.token)) cb(e.token);
  });
  return { supported: true, remove: () => handle.remove() };
}
