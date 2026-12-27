/**
 * ConnectMobile shell contract: the Capacitor shell's session and
 * device model, platform-neutral so iOS/Android share one rule set and the
 * server sees one shape. Auth stays on the server's existing session + step-up
 * doors; the shell adds device registration on top, never a second auth path.
 * Every rule reads the settings contract (settings.ts): enabled and killSwitch
 * gate sign-in, maxDevicesPerUser caps registrations, biometric/2FA flags gate
 * unlock.
 */
import type { ConnectMobileSettings } from './settings.js';
import { connectorMobileStatus } from './connector-status.js';

export type ShellScreen =
  | 'signIn'
  | 'deviceSetup'
  | 'home'
  | 'myWork'
  | 'approvals'
  | 'inbox'
  | 'sites'
  | 'attendance'
  | 'connect'
  | 'settings'
  | 'locked'
  | 'killed';

export interface DeviceRegistration {
  /** Server-issued id once registered; null until the first sync of the registration. */
  deviceId: string | null;
  platform: 'ios' | 'android';
  /** Stable per-install id the server uses to recognise a reinstall. */
  installId: string;
  pushToken: string | null;
  attested: boolean;
  createdAt: string;
  lastSeenAt: string;
}

export type SessionState =
  | { kind: 'signedOut' }
  | { kind: 'signingIn' }
  | { kind: 'registeringDevice'; installId: string }
  | { kind: 'active'; deviceId: string; userId: string }
  | { kind: 'locked'; deviceId: string; userId: string }
  | { kind: 'revoked'; reason: 'kill_switch' | 'device_limit' | 'admin' };

/** Connect-screen restore intent: server connector states + language, passed only when
 * the shell restores/deep-links the connect screen; the connect model gates landing there. */
export interface ConnectRestore {
  states: Record<string, { enabled?: unknown }>;
  lang: 'ar' | 'en';
}

/** The first screen a session state lands on; the shell never routes around it. */
export function homeScreenFor(
  state: SessionState, settings: ConnectMobileSettings, connect?: ConnectRestore,
): ShellScreen {
  if (!settings.enabled || settings.killSwitch || state.kind === 'revoked') return 'killed';
  switch (state.kind) {
    case 'signedOut':
    case 'signingIn':
      return 'signIn';
    case 'registeringDevice':
      return 'deviceSetup';
    case 'locked':
      return 'locked';
    case 'active':
      return connect && connectScreenModel(settings, connect.states, connect.lang).available
        ? 'connect' : 'home';
  }
}

/** Device cap: a new registration is refused when the user is already at the limit (oldest must be retired first). */
export function canRegisterDevice(
  settings: ConnectMobileSettings,
  existing: readonly DeviceRegistration[],
): { ok: true } | { ok: false; reason: 'disabled' | 'kill_switch' | 'device_limit' } {
  if (!settings.enabled) return { ok: false, reason: 'disabled' };
  if (settings.killSwitch) return { ok: false, reason: 'kill_switch' };
  if (existing.length >= settings.auth.maxDevicesPerUser) return { ok: false, reason: 'device_limit' };
  return { ok: true };
}

/** Unlock rule: biometrics when required, PIN only when the settings allow it as a fallback. */
export function unlockMethods(settings: ConnectMobileSettings): ReadonlyArray<'biometric' | 'pin'> {
  const m: Array<'biometric' | 'pin'> = [];
  if (settings.auth.biometricRequired) m.push('biometric');
  if (settings.auth.pinFallbackAllowed) m.push('pin');
  if (m.length === 0) m.push('biometric', 'pin');
  return m;
}

/** Idle lock: the session locks after the configured minutes; a locked session keeps its data and pending work. */
export function idleLockAt(settings: ConnectMobileSettings, lastActiveAt: string): string {
  return new Date(Date.parse(lastActiveAt) + settings.auth.sessionIdleLockMinutes * 60_000).toISOString();
}

/**
 * Connect screen model: the connector status strip (Teams, Zoom, Google
 * Meet, extra messaging) the shell renders on the 'connect' screen. The
 * states come from the server surface
 * GET /settings/integrations/external/extra-messaging/packages; the shell
 * only labels and gates them. Fail-closed: while Connect Mobile is off,
 * kill-switched, or every connect feature (chat, meetings, video calls)
 * is off, no connector may show enabled on the phone, whatever the
 * server state says. Status only: no secret or activation proof field
 * exists in the row shape.
 */
export function connectScreenModel(
  settings: ConnectMobileSettings,
  states: Record<string, { enabled?: unknown }>,
  lang: 'ar' | 'en',
): {
  screen: Extract<ShellScreen, 'connect' | 'killed'>;
  available: boolean;
  connectors: ReturnType<typeof connectorMobileStatus>;
} {
  const available = settings.enabled && !settings.killSwitch
    && (settings.connect.chatEnabled || settings.connect.meetingsEnabled
      || settings.connect.videoCallsEnabled);
  const connectors = connectorMobileStatus(states, lang)
    .map((c) => (available ? c : { ...c, enabled: false }));
  return {
    screen: settings.enabled && !settings.killSwitch ? 'connect' : 'killed',
    available,
    connectors,
  };
}
