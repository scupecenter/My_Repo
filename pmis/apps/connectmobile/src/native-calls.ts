/**
 * Native call surface contract (packages 35 LiveKit / 42 TURN, point 9):
 * the one mapping between a Connect call (migration 8064) and the phone's
 * own call UI -- CallKit on iOS (CXProvider / CXCallController, PushKit
 * VoIP push) and ConnectionService on Android (TelecomManager phone
 * account, self-managed Connection). The Capacitor plugin in
 * apps/web (NativeCalls) implements this contract in Swift/Java; this
 * module is the platform-neutral state machine both sides obey, so the
 * behaviour is unit-tested once and never re-decided per platform.
 *
 * Rules that never bend:
 * - An incoming-call wake carries IDs only (call id + route), the same
 *   rule as the delivery log (99956): never a title, a room name, a
 *   token or a secret. The caller name shown by the system call UI is
 *   fetched after auth, or the generic label is shown.
 * - The system call UI is reported before any media joins: iOS refuses
 *   a VoIP push that does not report a call to CallKit, and Android
 *   requires the Connection to exist before audio focus. Answering in
 *   the system UI is what authorizes the join; declining ends the
 *   ledger call through the same POST /calls/:id/end door.
 * - One native call per ledger call, keyed by a stable UUID derived
 *   from the call id, so a replayed push or a second start of the live
 *   call reports the same system call instead of ringing twice.
 * - Mute, hold and audio route are system-UI actions mirrored into the
 *   LiveKit room; they never bypass the server switches (calls.features
 *   and the mobile callsEnabled/videoCallsEnabled gates in calls.ts).
 */
import { callRouteFor, type CallSurface } from './calls.js';

export type NativeCallPlatform = 'ios' | 'android';

/** The system call-UI framework each platform must use; there is no second wrapper. */
export const NATIVE_CALL_FRAMEWORK: Record<NativeCallPlatform, string> = {
  ios: 'CallKit (CXProvider + CXCallController, PushKit VoIP)',
  android: 'ConnectionService (TelecomManager, self-managed Connection)',
};

export type NativeCallState =
  | 'ringing' // reported to the system UI, not yet answered
  | 'connecting' // answered/started, media joining
  | 'active' // media joined
  | 'held'
  | 'ended';

export type NativeCallAction =
  | 'answer'
  | 'decline'
  | 'end'
  | 'mute'
  | 'unmute'
  | 'hold'
  | 'unhold'
  | 'audio_route';

/** The IDs-only wake payload (PushKit on iOS, high-priority FCM data on Android). */
export interface NativeCallWake {
  type: 'call_incoming';
  call_id: string;
  route_id: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validate a wake payload before it reaches the system call UI. Anything
 * carrying content beyond the two IDs is refused whole: a wake that
 * smuggles a title, room or token must never ring.
 */
export function parseNativeCallWake(raw: unknown): NativeCallWake | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.type !== 'call_incoming') return null;
  if (typeof o.call_id !== 'string' || !UUID_RE.test(o.call_id)) return null;
  if (o.route_id !== callRouteFor(o.call_id)) return null;
  for (const k of Object.keys(o)) {
    if (k !== 'type' && k !== 'call_id' && k !== 'route_id') return null;
  }
  return { type: 'call_incoming', call_id: o.call_id, route_id: o.route_id };
}

/**
 * The stable system-call UUID for one ledger call. CallKit and
 * ConnectionService both key a call by UUID; deriving it from the call
 * id (version/variant bits set) makes a replayed wake idempotent.
 */
export function nativeCallUuid(callId: string): string {
  if (!UUID_RE.test(callId)) throw new Error('call_id_must_be_uuid');
  const hex = callId.replace(/-/g, '').toLowerCase().split('');
  hex[12] = '5'; // version 5 (name-based shape)
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16); // variant
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface NativeCallDescriptor {
  callId: string;
  uuid: string;
  surface: CallSurface;
  video: boolean;
  /** Generic label until the post-auth fetch names the caller; never from the wake. */
  displayName: string;
  route: string;
}

export function describeNativeCall(input: {
  callId: string;
  surface: CallSurface;
  video: boolean;
  callerName?: string | null;
}): NativeCallDescriptor {
  const name = (input.callerName ?? '').trim();
  return {
    callId: input.callId,
    uuid: nativeCallUuid(input.callId),
    surface: input.surface,
    video: input.video === true,
    displayName: name ? name.slice(0, 120) : 'Connect call',
    route: callRouteFor(input.callId),
  };
}

/** iOS CXProviderConfiguration the plugin must install (video follows the switch). */
export function callKitProviderConfig(video: boolean): {
  supportsVideo: boolean;
  maximumCallGroups: number;
  maximumCallsPerCallGroup: number;
  supportedHandleTypes: string[];
  includesCallsInRecents: boolean;
} {
  return {
    supportsVideo: video === true,
    maximumCallGroups: 1,
    maximumCallsPerCallGroup: 1,
    supportedHandleTypes: ['generic'],
    // A work call is not a phone-book entry: never write it to Recents.
    includesCallsInRecents: false,
  };
}

/** Android PhoneAccount capabilities the plugin must register (self-managed). */
export function connectionServiceAccount(video: boolean): {
  capabilities: string[];
  videoState: 'bidirectional' | 'audio_only';
  supportsHold: boolean;
  supportsMute: boolean;
} {
  return {
    // CAPABILITY_SELF_MANAGED | CAPABILITY_SUPPORT_HOLD | CAPABILITY_MUTE
    capabilities: ['self_managed', 'support_hold', 'mute'],
    videoState: video === true ? 'bidirectional' : 'audio_only',
    supportsHold: true,
    supportsMute: true,
  };
}

export type NativeCallTransition =
  | { ok: true; state: NativeCallState }
  | { ok: false; reason: 'illegal_transition' | 'already_ended' };

const TRANSITIONS: Record<NativeCallState, Partial<Record<NativeCallAction, NativeCallState>>> = {
  ringing: { answer: 'connecting', decline: 'ended', end: 'ended' },
  connecting: { end: 'ended', mute: 'connecting', unmute: 'connecting' },
  active: { end: 'ended', mute: 'active', unmute: 'active', hold: 'held', audio_route: 'active' },
  held: { end: 'ended', unhold: 'active', mute: 'held', unmute: 'held', audio_route: 'held' },
  ended: {},
};

/** One state machine for both system UIs; an ended call accepts nothing. */
export function nativeCallTransition(state: NativeCallState, action: NativeCallAction): NativeCallTransition {
  if (state === 'ended') return { ok: false, reason: 'already_ended' };
  const next = TRANSITIONS[state][action];
  if (!next) return { ok: false, reason: 'illegal_transition' };
  return { ok: true, state: next };
}

/** Media joined: connecting becomes active; anything else is a bug, refused. */
export function nativeCallConnected(state: NativeCallState): NativeCallTransition {
  if (state === 'ended') return { ok: false, reason: 'already_ended' };
  if (state !== 'connecting') return { ok: false, reason: 'illegal_transition' };
  return { ok: true, state: 'active' };
}

/**
 * What a system-UI action must do on the server/media side. Decline and
 * end close the ledger call through the one end door; answer authorizes
 * the token join; mute/hold/route mirror into the room only.
 */
export function nativeCallEffect(action: NativeCallAction): 'join_room' | 'end_ledger_call' | 'mirror_to_room' {
  if (action === 'answer') return 'join_room';
  if (action === 'decline' || action === 'end') return 'end_ledger_call';
  return 'mirror_to_room';
}

/** Ring timeout: an unanswered system call ends itself (matches the delivery expire rule). */
export const NATIVE_CALL_RING_TIMEOUT_SECONDS = 45;
