import { Capacitor, registerPlugin } from '@capacitor/core';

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
  return call((p) => p.reportIncomingCall({ ...opts, displayName: opts.displayName.slice(0, 120) || 'Connect call' }));
}

export function startOutgoingNativeCall(opts: {
  callId: string; uuid: string; displayName: string; video: boolean;
}): Promise<NativeCallResult> {
  if (!UUID_RE.test(opts.callId) || !UUID_RE.test(opts.uuid)) {
    return Promise.resolve({ supported: false, reason: 'bad-id' });
  }
  return call((p) => p.startOutgoingCall({ ...opts, displayName: opts.displayName.slice(0, 120) || 'Connect call' }));
}

export function reportNativeCallConnected(uuid: string): Promise<NativeCallResult> {
  return call((p) => p.reportConnected({ uuid }));
}

export function endNativeCall(
  uuid: string,
  reason: 'declined' | 'ended' | 'timeout' | 'remote' | 'failed',
): Promise<NativeCallResult> {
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
  const handle = await p.addListener('nativeCallAction', cb);
  return { supported: true, remove: () => handle.remove() };
}
