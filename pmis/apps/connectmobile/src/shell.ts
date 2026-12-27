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
  ConnectE2eClient,
  E2E_MAX_ATTEMPTS,
  E2eClientError,
  e2eRetryDelayMs,
  payloadCarriesSecret,
  shouldRetryE2e,
  type E2eDeliveryLogEntry,
  type E2eTransport,
  type E2eTransportResponse,
} from './e2e.js';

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
 * Connect screen E2E session: the production consumer of the Connect E2E
 * mobile client. The shell creates it only for an active session while the
 * app is enabled and not killed; every Connect-screen E2E action (identity,
 * devices, directory, thread keys, encrypted replies) goes through this
 * session, which owns the one ConnectE2eClient for the signed-in user.
 * The shell injects its authenticated transport and access token; private
 * keys stay in the shell key store and never enter the session.
 */

export interface ConnectE2eSessionDeps {
  /** The shell's authenticated HTTP stack (base URL + session headers). */
  transport: (req: {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    body?: unknown;
    headers: Record<string, string>;
  }) => Promise<E2eTransportResponse>;
  /** Bearer token when the shell holds one; omitted when the shell transport authenticates by session cookie. */
  accessToken?: () => Promise<string>;
  /** Live settings read, so an admin kill switch stops the next call. */
  settings: () => ConnectMobileSettings;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface ConnectE2eSession {
  screen: 'connect';
  e2eSettings: ConnectE2eClient['e2eSettings'];
  identity: ConnectE2eClient['identity'];
  createIdentity: ConnectE2eClient['createIdentity'];
  saveRecoveryBackup: ConnectE2eClient['saveRecoveryBackup'];
  recoveryBackup: ConnectE2eClient['recoveryBackup'];
  deleteIdentity: ConnectE2eClient['deleteIdentity'];
  devices: ConnectE2eClient['devices'];
  registerDevice: ConnectE2eClient['registerDevice'];
  approveDevice: ConnectE2eClient['approveDevice'];
  revokeDevice: ConnectE2eClient['revokeDevice'];
  directory: ConnectE2eClient['directory'];
  threadKeys: ConnectE2eClient['threadKeys'];
  distributeKeys: ConnectE2eClient['distributeKeys'];
  reply: ConnectE2eClient['reply'];
  startThread: ConnectE2eClient['startThread'];
  upgradeThread: ConnectE2eClient['upgradeThread'];
  deliveryLog: () => readonly E2eDeliveryLogEntry[];
  /** Refuse a payload carrying a secret field before it is offered to send. */
  payloadRefused: (payload: unknown) => boolean;
  /** Retry policy the Connect screen shows for a failed send. */
  retryPolicy: (attempt: number, status: number | null) => {
    maxAttempts: number; willRetry: boolean; delayMs: number;
  };
  /** True when an error is the client's own refusal (off/killed/secret/http). */
  isRefusal: (error: unknown) => error is E2eClientError;
}

export function connectE2eSession(
  state: SessionState,
  deps: ConnectE2eSessionDeps,
): ConnectE2eSession | null {
  const settings = deps.settings();
  if (state.kind !== 'active' || !settings.enabled || settings.killSwitch) return null;
  const transport: E2eTransport = deps.transport;
  const client = new ConnectE2eClient({
    settings: deps.settings,
    accessToken: deps.accessToken,
    transport,
    sleep: deps.sleep,
    now: deps.now,
  });
  return {
    screen: 'connect',
    e2eSettings: () => client.e2eSettings(),
    identity: () => client.identity(),
    createIdentity: (identityPublicKey) => client.createIdentity(identityPublicKey),
    saveRecoveryBackup: (sealedBackup) => client.saveRecoveryBackup(sealedBackup),
    recoveryBackup: () => client.recoveryBackup(),
    deleteIdentity: (reason) => client.deleteIdentity(reason),
    devices: () => client.devices(),
    registerDevice: (devicePublicKey, deviceSigningPublicKey, certificate) =>
      client.registerDevice(devicePublicKey, deviceSigningPublicKey, certificate),
    approveDevice: (id) => client.approveDevice(id),
    revokeDevice: (id) => client.revokeDevice(id),
    directory: (userIds) => client.directory(userIds),
    threadKeys: (threadId) => client.threadKeys(threadId),
    distributeKeys: (threadId, version, envelopes) =>
      client.distributeKeys(threadId, version, envelopes),
    reply: (threadId, ciphertext, keyVersion) => client.reply(threadId, ciphertext, keyVersion),
    startThread: (threadId, toUserId, subject, ciphertext, envelopes) =>
      client.startThread(threadId, toUserId, subject, ciphertext, envelopes),
    upgradeThread: (threadId) => client.upgradeThread(threadId),
    deliveryLog: () => client.deliveryLog(),
    payloadRefused: (payload) => payloadCarriesSecret(payload),
    retryPolicy: (attempt, status) => ({
      maxAttempts: E2E_MAX_ATTEMPTS,
      willRetry: shouldRetryE2e(attempt, status),
      delayMs: e2eRetryDelayMs(attempt),
    }),
    isRefusal: (error): error is E2eClientError => error instanceof E2eClientError,
  };
}
