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

/** The Connect call endpoints of 8064 the phone surface consumes; one list, no second copy. */
export const CALL_ENDPOINTS = {
  features: 'GET /calls/features',
  start: 'POST /calls',
  live: 'GET /calls/live',
  state: 'GET /calls/:id',
  token: 'POST /calls/:id/token',
  end: 'POST /calls/:id/end',
  egress: 'POST /calls/:id/egress',
} as const;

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

/**
 * The real mobile calls client (item 27): wired to the 8064 endpoints above
 * over an injected transport (the shell passes its authenticated fetch; the
 * access token comes from the shell's session and is never stored here).
 * Online-only and gated by mayJoinCall before every start/join; the room
 * token is cached in memory until shortly before its server TTL, concurrent
 * joins of one call dedupe to a single token fetch, transient failures retry
 * with the policy above, and every attempt is written to a bounded in-memory
 * delivery log that carries method/path/status/attempt only -- never a token,
 * a secret, a room name or a body. A call that still cannot be joined after
 * the attempt budget is dead-lettered in that log (outcome 'dead_letter')
 * instead of being silently dropped. The media connection itself is the
 * shell's LiveKit room adapter, injected as `connector`: join() fetches the
 * token and hands url+token+ICE servers to it, so this client is the one
 * wired path from the phone surface to a live room.
 */
export interface CallTransportResponse { status: number; body: unknown }
export type CallTransport = (req: {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  headers: Record<string, string>;
}) => Promise<CallTransportResponse>;

export interface CallRoomGrant {
  token: string;
  url: string;
  room: string;
  ttlSeconds: number;
  iceServers: { urls: string; username: string; credential: string }[];
}

export interface CallRoomConnector {
  connect(grant: CallRoomGrant, opts: { video: boolean }): Promise<void>;
  disconnect(): Promise<void>;
}

export interface CallDeliveryLogEntry {
  at: string;
  method: string;
  path: string;
  attempt: number;
  status: number | null;
  outcome: 'ok' | 'retry' | 'refused' | 'dead_letter';
}

export class CallClientError extends Error {
  constructor(readonly reason: string, readonly status: number | null) {
    super(reason);
    this.name = 'CallClientError';
  }
}

const LOG_MAX = 100;

export class ConnectCallsClient {
  private readonly baseUrl: string;
  private readonly log: CallDeliveryLogEntry[] = [];
  private readonly tokenCache = new Map<string, { grant: CallRoomGrant; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<CallRoomGrant>>();

  constructor(private readonly opts: {
    /** API base, https only (http allowed for a local dev server on loopback). */
    baseUrl: string;
    settings: () => ConnectMobileSettings;
    online: () => boolean;
    /** The shell session's access token, fetched per request, never stored. */
    accessToken: () => Promise<string>;
    transport?: CallTransport;
    connector?: CallRoomConnector;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  }) {
    const u = new URL(opts.baseUrl);
    const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
      throw new CallClientError('base_url_must_be_https', null);
    }
    if (u.username || u.password) throw new CallClientError('base_url_must_not_carry_credentials', null);
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
  }

  /** Start/stop the Egress recording of one call (9995691); the server door refuses non-starters and a recording switch that is off. */
  async egress(callId: string, action: 'start' | 'stop'): Promise<{ call_id: string; egress_id: string | null; status: string }> {
    this.gate();
    return this.request('POST', `/calls/${callId}/egress`, { action });
  }

  /** The bounded delivery log (newest last); zero secrets by construction. */
  deliveryLog(): readonly CallDeliveryLogEntry[] {
    return [...this.log];
  }

  private record(e: CallDeliveryLogEntry): void {
    this.log.push(e);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }

  private gate(): void {
    const g = mayJoinCall(this.opts.settings(), this.opts.online());
    if (!g.ok) throw new CallClientError(g.reason, null);
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, retry = false): Promise<T> {
    const transport = this.opts.transport ?? (async (req) => {
      const res = await fetch(`${this.baseUrl}${req.path}`, {
        method: req.method,
        headers: req.headers,
        body: req.body === undefined ? undefined : JSON.stringify(req.body),
        redirect: 'manual',
      });
      const text = await res.text();
      let parsed: unknown = null;
      try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
      return { status: res.status, body: parsed };
    });
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const max = retry ? CALL_TOKEN_MAX_ATTEMPTS : 1;
    for (let attempt = 1; attempt <= max; attempt++) {
      let status: number | null = null;
      try {
        const token = await this.opts.accessToken();
        const res = await transport({
          method, path, body,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        });
        status = res.status;
        if (status >= 200 && status < 300) {
          this.record({ at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status, outcome: 'ok' });
          return res.body as T;
        }
        const willRetry = retry && shouldRetryTokenFetch(attempt, status);
        this.record({
          at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status,
          outcome: willRetry ? 'retry' : retry && attempt >= max && shouldRetryTokenFetch(attempt - 1, status) ? 'dead_letter' : 'refused',
        });
        if (!willRetry) throw new CallClientError(`http_${status}`, status);
      } catch (e) {
        if (e instanceof CallClientError) throw e;
        const willRetry = retry && shouldRetryTokenFetch(attempt, null);
        this.record({
          at: new Date(this.opts.now?.() ?? Date.now()).toISOString(), method, path, attempt, status: null,
          outcome: willRetry ? 'retry' : retry ? 'dead_letter' : 'refused',
        });
        if (!willRetry) throw new CallClientError('network', null);
      }
      await sleep(callTokenRetryDelayMs(attempt));
    }
    throw new CallClientError('dead_letter', null);
  }

  features(): Promise<Record<string, unknown>> {
    return this.request('GET', '/calls/features');
  }

  async start(kind: CallSurface, refId: string): Promise<Record<string, unknown>> {
    this.gate();
    return this.request('POST', '/calls', { kind, ref_id: refId });
  }

  liveFor(kind: CallSurface, refId: string): Promise<{ id: string | null }> {
    return this.request('GET', `/calls/live?kind=${encodeURIComponent(kind)}&ref_id=${encodeURIComponent(refId)}`);
  }

  state(callId: string): Promise<Record<string, unknown>> {
    return this.request('GET', `/calls/${encodeURIComponent(callId)}`);
  }

  async end(callId: string): Promise<void> {
    this.tokenCache.delete(callId);
    await this.request('POST', `/calls/${encodeURIComponent(callId)}/end`);
  }

  /**
   * The room grant for one call: memory-cached until 30 s before the server
   * TTL, deduped while in flight, retried on transient failure only.
   */
  async token(callId: string): Promise<CallRoomGrant> {
    this.gate();
    const now = this.opts.now?.() ?? Date.now();
    const cached = this.tokenCache.get(callId);
    if (cached && cached.expiresAt - 30_000 > now) return cached.grant;
    const flying = this.inFlight.get(callId);
    if (flying) return flying;
    const p = (async (): Promise<CallRoomGrant> => {
      const raw = await this.request<{
        token: string; url: string; room: string; ttl_seconds: number;
        ice_servers?: { urls: string; username: string; credential: string }[];
      }>('POST', `/calls/${encodeURIComponent(callId)}/token`, undefined, true);
      const grant: CallRoomGrant = {
        token: raw.token, url: raw.url, room: raw.room,
        ttlSeconds: raw.ttl_seconds, iceServers: raw.ice_servers ?? [],
      };
      this.tokenCache.set(callId, { grant, expiresAt: (this.opts.now?.() ?? Date.now()) + grant.ttlSeconds * 1000 });
      return grant;
    })();
    this.inFlight.set(callId, p);
    try {
      return await p;
    } finally {
      this.inFlight.delete(callId);
    }
  }

  /** Join the live room: fetch the grant and hand it to the shell's LiveKit adapter. */
  async join(callId: string): Promise<CallRoomGrant> {
    const grant = await this.token(callId);
    if (this.opts.connector) {
      await this.opts.connector.connect(grant, { video: videoCallsOn(this.opts.settings()) });
    }
    return grant;
  }

  async leave(callId: string): Promise<void> {
    this.tokenCache.delete(callId);
    if (this.opts.connector) await this.opts.connector.disconnect();
  }
}
