/**
 * Connect Mobile calls contract: voice, video and group calls on the phone
 * surface, consuming the Connect call endpoints of migration 8064
 * (contract 0.15.8064). The server owns membership, the module switch and
 * the room token mint; this contract carries the device-side rules only.
 * This is the one mobile calls contract: it lives in Connect Mobile, the
 * one mobile application, and there is no second mobile shell.
 *
 * Calls are online-only, like approvals: the briefcase never stores a call,
 * a room name or a token, and a call never starts offline. The token is
 * fetched per join, is held in memory only and is refreshed by re-joining;
 * the server secret never reaches the device. An incoming-call notification
 * follows the IDs-only push rule: it carries the call id and the route, and
 * the content is fetched after auth.
 *
 * Both mobile call switches (connect.callsEnabled and
 * connect.videoCallsEnabled) are OFF by default: an admin turns them on
 * from Settings > Connect > Mobile, on top of the server calls.features
 * switch, which is also off by default.
 */
import type { ConnectMobileSettings } from './settings.js';

export type CallSurface = 'direct' | 'channel' | 'meeting';

/** Whether the calls surface shows at all: app on, no kill switch, the Connect calls switch on. */
export function callsSurfaceOn(settings: ConnectMobileSettings): boolean {
  return settings.enabled && !settings.killSwitch && settings.connect.callsEnabled;
}

/** Whether video shows on the phone: the calls surface plus the video switch (both off by default). */
export function videoCallsOn(settings: ConnectMobileSettings): boolean {
  return callsSurfaceOn(settings) && settings.connect.videoCallsEnabled;
}

/** Screen share on the phone (9995691): the calls surface plus the server calls.features screen_share switch (OFF by default); the room token only carries the screen_share publish source when the admin enabled it. */
export function screenShareOn(settings: ConnectMobileSettings, serverScreenShare: boolean): boolean {
  return callsSurfaceOn(settings) && serverScreenShare === true;
}

/** Recording control on the phone (9995691): starter/organizer only, enforced again by the server door; shown only while the server recording switch is on (OFF by default). */
export function recordingControlOn(settings: ConnectMobileSettings, serverRecording: boolean, mine: boolean): boolean {
  return callsSurfaceOn(settings) && serverRecording === true && mine === true;
}

export type JoinGate = { ok: true } | { ok: false; reason: 'disabled' | 'killed' | 'calls_off' | 'offline' };

/**
 * Whether a call may be joined or started now. Online-only: the briefcase
 * never carries a call and a dead connection never starts one. The server
 * re-checks membership and the module switch on every start and every token.
 */
export function mayJoinCall(settings: ConnectMobileSettings, online: boolean): JoinGate {
  if (!settings.enabled) return { ok: false, reason: 'disabled' };
  if (settings.killSwitch) return { ok: false, reason: 'killed' };
  if (!settings.connect.callsEnabled) return { ok: false, reason: 'calls_off' };
  if (!online) return { ok: false, reason: 'offline' };
  return { ok: true };
}

/** The in-app route of one call (the deep link of an incoming-call notification). */
export function callRouteFor(callId: string): string {
  return `connect/calls/${callId}`;
}

export interface CallTokenRules {
  /** Where the token lives on the device. Memory only: never the briefcase, never disk. */
  storage: 'memory';
  /** Seconds the server says the token is good for; a re-join mints a fresh one. */
  honorTtlSeconds: true;
  /** Whether video shows: the server-side per-surface switch, passed in by the caller. */
  videoAllowed: boolean;
}

export function tokenRules(videoAllowed: boolean): CallTokenRules {
  return { storage: 'memory', honorTtlSeconds: true, videoAllowed };
}

/**
 * Retry policy for fetching the room token (POST /calls/:id/token). The mint
 * is idempotent for the caller (a re-join mints a fresh token and the old
 * one simply expires), so a transient failure is retried with backoff: a
 * network failure (no status), 408, 429 or any 5xx. A refusal that will not
 * change by asking again (401/403 membership or switch, 404, 409 not
 * configured) is never retried. At most CALL_TOKEN_MAX_ATTEMPTS tries in
 * total, waiting callTokenRetryDelayMs between them.
 */
export const CALL_TOKEN_MAX_ATTEMPTS = 3;

export function shouldRetryTokenFetch(attempt: number, status: number | null): boolean {
  if (attempt >= CALL_TOKEN_MAX_ATTEMPTS) return false;
  if (status === null) return true;
  return status === 408 || status === 429 || status >= 500;
}

/** Backoff before the next token fetch: 400 ms, then 800 ms, capped at 2 s. */
export function callTokenRetryDelayMs(attempt: number): number {
  return Math.min(400 * 2 ** Math.max(0, attempt - 1), 2000);
}
