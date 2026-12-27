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
import {
  ITSM_ENDPOINTS, ITSM_LABELS, ITSM_PERMISSION_KEY, ITSM_ROUTE_ID,
  buildItsmDeleteConnectionRequest, buildItsmDeleteLinksRequest,
  buildItsmPushRequest, buildItsmReportRequest, buildItsmSyncRequest,
  buildItsmTestRequest, evaluateItsmSync, itsmEnabled,
  type ItsmConnectionState, type ItsmLanguage, type ItsmPushInput,
  type ItsmRequest,
} from './itsm.js';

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
  | 'itsm'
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

/** The first screen a session state lands on; the shell never routes around it. */
export function homeScreenFor(state: SessionState, settings: ConnectMobileSettings): ShellScreen {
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
      return 'home';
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
 * ServiceNow/Zendesk screen (package 54): the shell's actual caller of the
 * ITSM mobile surface. The screen is offered only to a holder of
 * admin.settings; while the connection is OFF it shows the off state and
 * every action is refused on the device before any request is built (the
 * server refuses again and re-checks the fingerprint-matched native test).
 */
export interface ItsmScreenModel {
  screen: 'itsm';
  routeId: typeof ITSM_ROUTE_ID;
  permissionKey: typeof ITSM_PERMISSION_KEY;
  visible: boolean;
  enabled: boolean;
  title: string;
  stateLabel: string;
  syncLabel: string;
  pushLabel: string;
  reportLabel: string;
  connectionsPath: string;
  templatesPath: string;
}

export function itsmScreenFor(
  state: ItsmConnectionState | null,
  permissions: readonly string[],
  language: ItsmLanguage = 'en',
): ItsmScreenModel {
  const labels = ITSM_LABELS[language];
  const enabled = itsmEnabled(state);
  return {
    screen: 'itsm',
    routeId: ITSM_ROUTE_ID,
    permissionKey: ITSM_PERMISSION_KEY,
    visible: permissions.includes(ITSM_PERMISSION_KEY),
    enabled,
    title: labels.title,
    stateLabel: enabled ? labels.on : labels.off,
    syncLabel: labels.sync,
    pushLabel: labels.push,
    reportLabel: labels.report,
    connectionsPath: ITSM_ENDPOINTS.connections,
    templatesPath: ITSM_ENDPOINTS.templates,
  };
}

export type ItsmShellAction =
  | { kind: 'sync'; reason: string }
  | { kind: 'push'; input: ItsmPushInput }
  | { kind: 'test'; key: string; reason: string }
  | { kind: 'deleteLinks'; key: string; reason: string }
  | { kind: 'deleteConnection'; key: string; reason: string }
  | { kind: 'report' };

/** The shell's authenticated transport: sends one built request as-is. */
export type ItsmTransport = (request: ItsmRequest) => Promise<unknown>;

/**
 * Dispatch one ITSM screen action through the shell transport. Every
 * request is built by the ITSM surface builders (direction, reason and
 * OFF refusals included); no secret field exists on any of them.
 */
export async function dispatchItsmAction(
  transport: ItsmTransport,
  state: ItsmConnectionState | null,
  action: ItsmShellAction,
): Promise<unknown> {
  switch (action.kind) {
    case 'sync': {
      const verdict = evaluateItsmSync(state, action.reason);
      if (!verdict.allowed) throw new Error(`itsm sync refused: ${verdict.refusal}`);
      return transport(buildItsmSyncRequest(state, action.reason));
    }
    case 'push':
      return transport(buildItsmPushRequest(state, action.input));
    case 'test':
      return transport(buildItsmTestRequest(action.key, action.reason));
    case 'deleteLinks':
      return transport(buildItsmDeleteLinksRequest(action.key, action.reason));
    case 'deleteConnection':
      return transport(buildItsmDeleteConnectionRequest(action.key, action.reason));
    case 'report':
      return transport(buildItsmReportRequest());
  }
}
