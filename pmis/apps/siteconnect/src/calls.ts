/**
 * SiteConnect calls contract: voice, video and group calls on the phone
 * surface, consuming the Connect call endpoints of migration 8064
 * (contract 0.15.8064). The server owns membership, the module switch and
 * the room token mint; this contract carries the device-side rules only.
 *
 * Calls are online-only, like approvals: the briefcase never stores a call,
 * a room name or a token, and a call never starts offline. The token is
 * fetched per join, is held in memory only and is refreshed by re-joining;
 * the server secret never reaches the device. An incoming-call notification
 * follows the IDs-only push rule: it carries the call id and the route, and
 * the content is fetched after auth.
 */
import type { SiteConnectSettings } from './settings.js';

/** The Connect call endpoints of 8064 the phone surface consumes; one list, no second copy. */
export const CALL_ENDPOINTS = {
  features: 'GET /calls/features',
  start: 'POST /calls',
  live: 'GET /calls/live',
  state: 'GET /calls/:id',
  token: 'POST /calls/:id/token',
  end: 'POST /calls/:id/end',
} as const;

export type CallSurface = 'direct' | 'channel' | 'meeting';

/** Whether the calls surface shows at all: app on, no kill switch, the Connect calls switch on. */
export function callsSurfaceOn(settings: SiteConnectSettings): boolean {
  return settings.enabled && !settings.killSwitch && settings.connect.callsEnabled;
}

export type JoinGate = { ok: true } | { ok: false; reason: 'disabled' | 'killed' | 'calls_off' | 'offline' };

/**
 * Whether a call may be joined or started now. Online-only: the briefcase
 * never carries a call and a dead connection never starts one. The server
 * re-checks membership and the module switch on every start and every token.
 */
export function mayJoinCall(settings: SiteConnectSettings, online: boolean): JoinGate {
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
