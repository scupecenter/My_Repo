import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config';
import type { AppConfig } from '../config/config';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { encryptSecret, decryptSecret, parseEncKey } from '../common/totp';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { problems, ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { applyContext, jobContext } from '../common/context';
import { checkWebhookUrl, isBlockedAddress, requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { isIP } from 'node:net';
import { probeTurnAllocation } from './turn-probe';

// Calls (migration 8064, contract 0.15.8064): voice, video and group calls in Connect, over LiveKit, behind
// calls.features (off by default). The database keeps the ledger and the configuration; this service mints the
// room token: a HMAC-SHA256 JWT (the LiveKit access token format), signed in-process with the configured key pair.
// No new dependency: node:crypto is enough.

const startBody = z.object({
  kind: z.enum(['direct', 'channel', 'meeting']),
  ref_id: z.guid(),
}).strict();
const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();
const configBody = z.object({
  reason: z.string().trim().min(3).max(500),
  url: z.url().max(500).optional(),
  api_key: z.string().trim().min(1).max(200).optional(),
  secret: z.string().min(1).max(500).optional(),
  clear_secret: z.boolean().optional(),
  turn_url: z.string().trim().max(500).optional(),
  turn_secret: z.string().min(1).max(500).optional(),
  clear_turn_secret: z.boolean().optional(),
  webhook_field_mapping: z.record(z.string(), z.string()).optional(),
  webhook_conflict_policy: z.enum(['source_wins', 'local_wins', 'reject']).optional(),
}).strict();
const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const testBody = z.object({
  reason: z.string().trim().min(3).max(500),
  url: z.url().max(500).optional(),
  api_key: z.string().trim().min(1).max(200).optional(),
  secret: z.string().min(1).max(500).optional(),
  turn_url: z.string().trim().max(500).optional(),
  turn_secret: z.string().min(1).max(500).optional(),
}).strict();

/** SHA-256 hex of a secret, for the test fingerprint; the plaintext never reaches the database. */
export function secretHash(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/**
 * The exact configuration a Test Connection proves (999569): URL, API key,
 * secret hash, TURN URL and TURN secret hash. The database recomputes the
 * same digest from the stored row (calls_config_fingerprint) and refuses to
 * enable calls unless a fresh successful test carries this fingerprint.
 */
export function callsConfigFingerprint(c: {
  url: string; apiKey: string; secretHash: string; turnUrl: string; turnSecretHash: string;
}): string {
  return createHash('sha256')
    .update([c.url, c.apiKey, c.secretHash, c.turnUrl, c.turnSecretHash].join('\n'), 'utf8')
    .digest('hex');
}

/** Syntax gate for a typed TURN address (turn:/turns: host[:port][?transport=udp|tcp], no credentials/fragment).
 * Parsed by hand: turn:/turns: are non-special URL schemes, so `new URL()` leaves hostname/port empty
 * and puts the authority in pathname -- a URL-based gate refuses every real TURN address. */
export function turnUrlError(raw: string): string | null {
  if (!raw) return null;
  const m = /^(turns?):(.+)$/i.exec(raw.trim());
  if (!m) return 'The TURN address must start with turn: or turns:.';
  let rest = m[2]!;
  if (rest.includes('#')) return 'The TURN address must not carry a fragment.';
  const q = rest.indexOf('?');
  if (q >= 0) {
    const query = rest.slice(q + 1);
    rest = rest.slice(0, q);
    if (!/^transport=(udp|tcp)$/i.test(query)) return 'The TURN address may only carry ?transport=udp or ?transport=tcp.';
  }
  if (rest.includes('@')) return 'The TURN address must not carry credentials.';
  if (rest.includes('/') || rest.includes('\\') || /\s/.test(rest)) return 'The TURN address is not allowed.';
  let host = rest;
  let port = '';
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']');
    if (close < 0) return 'The TURN address is not allowed.';
    host = rest.slice(1, close);
    const tail = rest.slice(close + 1);
    if (tail) {
      if (!tail.startsWith(':')) return 'The TURN address is not allowed.';
      port = tail.slice(1);
    }
  } else if (rest.includes(':')) {
    const i = rest.lastIndexOf(':');
    host = rest.slice(0, i);
    port = rest.slice(i + 1);
    if (host.includes(':')) return 'The TURN address is not allowed.';
  }
  if (port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    return 'The TURN address port is not allowed.';
  }
  host = host.replace(/\.$/, '').toLowerCase();
  if (!host || host.includes('%')) return 'The TURN address is not allowed.';
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return 'The TURN address must be a public address, not an internal name.';
  }
  if (isIP(host)) {
    if (isBlockedAddress(host)) return 'The TURN address must be a public address, not a private or internal one.';
  } else if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    return 'The TURN address host is not allowed.';
  }
  return null;
}

/**
 * Retry policy for the LiveKit connection test (RoomService/ListRooms): a
 * transient failure (network error, 408, 429, 5xx) is retried with backoff,
 * at most CALL_TEST_MAX_ATTEMPTS tries in total. A refusal that will not
 * change by asking again (401/403 wrong key pair, any other 4xx) is never
 * retried, so a wrong secret is reported at once, not after three tries.
 */
export const CALL_TEST_MAX_ATTEMPTS = 3;

export function shouldRetryCallTest(attempt: number, status: number | null): boolean {
  if (attempt >= CALL_TEST_MAX_ATTEMPTS) return false;
  if (status === null) return true;
  return status === 408 || status === 429 || status >= 500;
}

/** Backoff before the next connection-test try: 400 ms, then 800 ms, capped at 2 s. */
export function callTestRetryDelayMs(attempt: number): number {
  return Math.min(400 * 2 ** Math.max(0, attempt - 1), 2000);
}

/** How long a successful connection test stays a valid activation proof. */
export const CALL_ACTIVATION_TEST_TTL_MS = 10 * 60 * 1000;

/**
 * Activation gate: calls may be switched on only after the exact configured
 * server passed the connection test recently. The recorded health is reset
 * by the database whenever the mode, URL, API key or secret changes
 * (99953), so a healthy row can never be proof for a different server.
 * Returns the refusal message, or null when enabling may proceed.
 */
export function callsActivationError(
  health: { status?: unknown; last_test_at?: unknown; last_test_ok?: unknown; fingerprint?: unknown } | null | undefined,
  now: number = Date.now(),
  fingerprint?: string | null,
): string | null {
  if (!health || health.status !== 'healthy' || health.last_test_ok !== true) {
    return 'Test the call server connection successfully in Settings > Connect > Calls before enabling calls.';
  }
  if (fingerprint !== undefined && health.fingerprint !== fingerprint) {
    return 'The call server configuration changed since the last successful test; test again in Settings > Connect > Calls before enabling calls.';
  }
  const at = typeof health.last_test_at === 'string' ? Date.parse(health.last_test_at) : NaN;
  if (!Number.isFinite(at) || at > now + 5 * 60 * 1000 || now - at > CALL_ACTIVATION_TEST_TTL_MS) {
    return 'The last successful call server test is too old; test again in Settings > Connect > Calls before enabling calls.';
  }
  return null;
}

/** Seconds a room token stays good. */
const TOKEN_TTL = 900;

const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

/** The LiveKit access token: a plain HS256 JWT whose `video` claim carries the room grants. */
export function mintCallToken(apiKey: string, secret: string, room: string, identity: string, name: string, ttlSeconds = TOKEN_TTL, screenShare = false): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: apiKey,
    sub: identity,
    name,
    nbf: now - 10,
    exp: now + ttlSeconds,
    video: { roomJoin: true, room, canPublish: true, canSubscribe: true,
      canPublishSources: screenShare ? ['camera', 'microphone', 'screen_share', 'screen_share_audio'] : ['camera', 'microphone'] },
  }));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

/** The LiveKit server-API token (roomList grant) the connection test presents to RoomService/ListRooms. */
export function mintCallAdminToken(apiKey: string, secret: string, ttlSeconds = 300): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: apiKey, sub: 'calls-connection-test', nbf: now - 10, exp: now + ttlSeconds,
    video: { roomList: true },
  }));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

/** coturn REST-API credential (use-auth-secret): username is the expiry, credential its HMAC-SHA1. */
export function turnCredential(turnSecret: string, identity: string, ttlSeconds = TOKEN_TTL): { username: string; credential: string } {
  const username = `${Math.floor(Date.now() / 1000) + ttlSeconds}:${identity}`;
  const credential = createHmac('sha1', turnSecret).update(username).digest('base64');
  return { username, credential };
}

/** The http(s) base of a ws(s) LiveKit address, for the server API. */
export function livekitHttpBase(url: string): string {
  return url.replace(/^ws:/i, 'http:').replace(/^wss:/i, 'https:').replace(/\/+$/, '');
}

/**
 * Syntax/literal gate for a typed (cloud) LiveKit address, applied when the
 * configuration is saved, when a room token is minted and before the
 * connection test: wss/https only (the admin token and the room token never
 * travel in clear), no credentials, no query/fragment, and never a
 * loopback/private/link-local/reserved literal or an internal name. The
 * connection test additionally resolves the name once, refuses it when ANY
 * answer is non-public (DNS rebinding / mixed answers), and pins the socket
 * to the validated addresses (pinned-https), so the admin token is only ever
 * presented to the validated public endpoint over verified TLS. There is
 * no embedded/installer mode (999569): every value is typed in Settings.
 */
export function cloudCallUrlError(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return 'The call server address is not a URL.'; }
  if (u.protocol !== 'wss:' && u.protocol !== 'https:') return 'The call server address must start with wss:// (cloud mode never sends tokens over a clear connection).';
  if (u.username || u.password) return 'The call server address must not carry credentials.';
  if (u.search || u.hash) return 'The call server address must not carry a query or fragment.';
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || host.includes('%')) return 'The call server address is not allowed.';
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return 'The call server address must be a public address, not an internal name.';
  }
  if (isIP(host) && isBlockedAddress(host)) return 'The call server address must be a public address, not a private or internal one.';
  return null;
}

const egressBody = z.object({ action: z.enum(['start', 'stop']) }).strict();

export interface LiveKitWebhookEvent { id: string; event: string; room: string | null; identity: string | null; egressId: string | null }
/** Admin field mapping for the inbound webhook (Settings): local field ->
 * vendor source path, plus the conflict policy when a mapped value differs
 * from the standard LiveKit field. Custom targets land nowhere else: the
 * recorded event stays IDs-only. */
export interface CallsWebhookMapping {
  fields?: Record<string, string>;
  conflict_policy?: 'source_wins' | 'local_wins' | 'reject';
}
const WEBHOOK_MAPPABLE = ['id', 'event', 'room', 'identity', 'egressId'] as const;
function webhookPathGet(o: Record<string, unknown>, path: string): unknown {
  let cur: unknown = o;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
export function applyCallsWebhookMapping(
  standard: LiveKitWebhookEvent, body: Record<string, unknown>,
  mapping?: CallsWebhookMapping | null,
): LiveKitWebhookEvent | null {
  if (!mapping?.fields) return standard;
  const policy = mapping.conflict_policy ?? 'source_wins';
  const out: LiveKitWebhookEvent = { ...standard };
  for (const target of WEBHOOK_MAPPABLE) {
    const source = mapping.fields[target];
    if (typeof source !== 'string' || !source) continue;
    const v = webhookPathGet(body, source);
    if (typeof v !== 'string' || !v) continue;
    const mapped = v.slice(0, target === 'room' ? 128 : 200);
    if (standard[target] !== null && standard[target] !== mapped) {
      if (policy === 'reject') return null;
      if (policy === 'local_wins') continue;
    }
    out[target] = mapped;
  }
  return out;
}

/**
 * Verify one LiveKit webhook delivery (9995691): HS256 JWT in the
 * Authorization header, iss = the configured API key, sha256 claim =
 * base64(sha256(raw body)), expiry live. Constant-time signature compare;
 * returns the IDs-only event or null. The body is never trusted before
 * the signature and digest both pass.
 */
export function verifyLiveKitWebhook(
  authHeader: string | undefined, rawBody: Buffer | undefined, apiKey: string, secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  mapping?: CallsWebhookMapping | null,
): LiveKitWebhookEvent | null {
  if (!authHeader || !rawBody || rawBody.length === 0 || rawBody.length > 262144) return null;
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  let given: Buffer;
  try { given = Buffer.from(parts[2]!, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let header: { alg?: unknown }; let claims: { iss?: unknown; exp?: unknown; sha256?: unknown };
  try {
    header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as { alg?: unknown };
    claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as { iss?: unknown; exp?: unknown; sha256?: unknown };
  } catch { return null; }
  if (header.alg !== 'HS256' || claims.iss !== apiKey) return null;
  if (typeof claims.exp !== 'number' || claims.exp < nowSeconds) return null;
  const digest = createHash('sha256').update(rawBody).digest('base64');
  if (typeof claims.sha256 !== 'string' || claims.sha256 !== digest) return null;
  let body: { id?: unknown; event?: unknown; room?: { name?: unknown }; participant?: { identity?: unknown }; egress_info?: { egress_id?: unknown } };
  try { body = JSON.parse(rawBody.toString('utf8')) as typeof body; } catch { return null; }
  if (typeof body.id !== 'string' || !body.id || typeof body.event !== 'string' || !body.event) return null;
  const standard: LiveKitWebhookEvent = {
    id: body.id.slice(0, 200), event: body.event.slice(0, 64),
    room: typeof body.room?.name === 'string' ? body.room.name.slice(0, 128) : null,
    identity: typeof body.participant?.identity === 'string' ? body.participant.identity.slice(0, 200) : null,
    egressId: typeof body.egress_info?.egress_id === 'string' ? body.egress_info.egress_id.slice(0, 200) : null,
  };
  return applyCallsWebhookMapping(standard, body as Record<string, unknown>, mapping);
}

interface CallsStoredConfig {
  mode: string; url: string; api_key: string; secret_enc: string | null;
  turn_url?: string; turn_secret_enc?: string | null;
  webhook_field_mapping?: Record<string, string> | null;
  webhook_conflict_policy?: string | null;
}

@Injectable()
export class CallsService {
  /** SSRF seams, replaced in tests: resolve+validate once, then connect only to the pinned addresses. */
  resolvePinned = resolveWebhookUrl;
  requestPinned = requestPinnedHttpsBody;
  probeTurn = probeTurnAllocation;
  checkPinned = checkWebhookUrl;

  constructor(
    private readonly door: DbDoorService,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The secret key is not configured.' });
    return k;
  }

  async features(): Promise<Record<string, unknown>> {
    return (await this.door.rawDoorR<Record<string, unknown> | null>(
      Prisma.sql`SELECT public.calls_features() AS r`)) ?? { enabled: false };
  }

  async featuresState(): Promise<Record<string, unknown>> {
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(Prisma.sql`SELECT calls_features_state() AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setFeatures(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      // Decision 520 guardrail 2: calls.features is declared in settings_registry (99954) and
      // written through the one settings engine door; the PUT merges the sent keys into the
      // shape in force, so the full clean value is what the door stores and audits.
      const cur = await this.features();
      const clean: Record<string, boolean> = {
        enabled: typeof b.value.enabled === 'boolean' ? b.value.enabled : Boolean(cur.enabled),
        video: typeof b.value.video === 'boolean' ? b.value.video : cur.video !== false,
        direct: typeof b.value.direct === 'boolean' ? b.value.direct : cur.direct !== false,
        channels: typeof b.value.channels === 'boolean' ? b.value.channels : cur.channels !== false,
        meetings: typeof b.value.meetings === 'boolean' ? b.value.meetings : cur.meetings !== false,
        screen_share: typeof b.value.screen_share === 'boolean' ? b.value.screen_share : cur.screen_share === true,
        recording: typeof b.value.recording === 'boolean' ? b.value.recording : cur.recording === true,
      };
      if (clean.enabled) {
        const cfg = await this.configState();
        const gate = callsActivationError(cfg.health as { status?: unknown; last_test_at?: unknown; last_test_ok?: unknown; fingerprint?: unknown } | null, Date.now(), typeof cfg.fingerprint === 'string' ? cfg.fingerprint : null);
        if (gate) throw problems.validation([{ path: '/value/enabled', code: 'invalid', message: gate }]);
      }
      await this.door.rawDoorR<Record<string, unknown>>(
        Prisma.sql`SELECT admin_save_setting('calls.features'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(clean)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return await this.featuresState();
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async configState(): Promise<Record<string, unknown>> {
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(Prisma.sql`SELECT calls_config_json() AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(configBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    if (b.url) {
      const syntax = cloudCallUrlError(b.url);
      if (syntax) throw problems.validation([{ path: '/url', code: 'invalid', message: syntax }]);
      const dns = await this.checkPinned(livekitHttpBase(b.url));
      if (dns) throw problems.validation([{ path: '/url', code: 'invalid', message: `The call server address is not a reachable public address (${dns}).` }]);
    }
    if (b.turn_url) {
      const turnSyntax = turnUrlError(b.turn_url);
      if (turnSyntax) throw problems.validation([{ path: '/turn_url', code: 'invalid', message: turnSyntax }]);
    }
    const enc = b.secret ? encryptSecret(this.encKey(), 'calls:server', Buffer.from(b.secret, 'utf8')) : null;
    const turnEnc = b.turn_secret ? encryptSecret(this.encKey(), 'calls:turn', Buffer.from(b.turn_secret, 'utf8')) : null;
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(
        Prisma.sql`SELECT calls_config_save(${b.url ?? null}::text, ${b.api_key ?? null}::text, ${enc}::text,
          ${b.secret ? secretHash(b.secret) : null}::text, ${b.clear_secret ?? false}::boolean,
          ${b.turn_url ?? null}::text, ${turnEnc}::text,
          ${b.turn_secret ? secretHash(b.turn_secret) : null}::text, ${b.clear_turn_secret ?? false}::boolean,
          ${b.reason}::text, ${etag}::int,
          ${b.webhook_field_mapping ? JSON.stringify(b.webhook_field_mapping) : null}::jsonb,
          ${b.webhook_conflict_policy ?? null}::text) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Complete delete (999569): config, both sealed secrets and the test proof are wiped, calls turn off. Audited, step-up. */
  async clearConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(reasonBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(
        Prisma.sql`SELECT admin_clear_calls_config(${b.reason}::text, ${etag}::int) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * Live connection test against the LiveKit server itself (RoomService/ListRooms with an admin
   * token): a wrong key/secret is refused by LiveKit and reported as such, a right one lists rooms.
   * Draft values from the settings screen are tested when given, else the stored configuration;
   * either way the recorded proof is bound to the exact fingerprint of what was tested (999569),
   * and a failure revokes any earlier proof. Zero env/installer: every value comes from Settings.
   */
  async testConfig(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(testBody, raw);
    await this.stepUp.require(auth);
    const cfg = await this.door.ownTransactionDoorR<CallsStoredConfig | null>(
      async (tx) => { await applyContext(tx, jobContext('calls_token')); },
      Prisma.sql`SELECT calls_config_for_token() AS r`);
    const started = Date.now();
    let ok = false;
    let detail = '';
    let attempts = 0;
    let fingerprint: string | null = null;
    try {
      const target = this.resolveServer(cfg, b);
      fingerprint = callsConfigFingerprint({
        url: target.url, apiKey: target.apiKey, secretHash: secretHash(target.secret),
        turnUrl: target.turnUrl, turnSecretHash: target.turnSecret ? secretHash(target.turnSecret) : '',
      });
      for (attempts = 1; attempts <= CALL_TEST_MAX_ATTEMPTS; attempts++) {
        let status: number | null = null;
        try {
          const headers = { 'content-type': 'application/json', authorization: `Bearer ${mintCallAdminToken(target.apiKey, target.secret)}` };
          const syntax = cloudCallUrlError(target.url);
          if (syntax) throw new Error(syntax);
          const resolved = await this.resolvePinned(`${target.httpBase}/twirp/livekit.RoomService/ListRooms`);
          if ('error' in resolved) throw new Error(`The call server address is not a public address (${resolved.error}); the admin token was not sent.`);
          const res = await this.requestPinned(resolved.target, {
            method: 'POST', headers, body: '{}', timeoutMs: 8000, maxResponseBytes: 65536,
          });
          status = res.status;
          const text = res.body.toString('utf8');
          if (res.status >= 200 && res.status < 300) {
            let rooms = 0;
            try { rooms = ((JSON.parse(text) as { rooms?: unknown[] }).rooms ?? []).length; } catch { rooms = 0; }
            ok = true;
            detail = `LiveKit answered ListRooms in ${Date.now() - started} ms (${rooms} live room${rooms === 1 ? '' : 's'}).`;
          } else if (res.status === 401 || res.status === 403) {
            detail = `LiveKit refused the API key/secret (HTTP ${res.status}): check the key pair in Settings > Connect > Calls.`;
          } else if (res.status >= 300 && res.status < 400) {
            detail = `LiveKit answered a redirect (HTTP ${res.status}) to ListRooms; redirects are never followed with the admin token.`;
          } else {
            detail = `LiveKit answered HTTP ${res.status} to ListRooms.`;
          }
        } catch (e) {
          detail = `The LiveKit server could not be reached: ${e instanceof Error ? e.message : 'network error'}`;
        }
        if (ok || !shouldRetryCallTest(attempts, status)) break;
        await new Promise((resolve) => setTimeout(resolve, callTestRetryDelayMs(attempts)));
      }
      if (attempts > 1) detail += ` (${attempts} attempts)`;
      if (ok && target.turnUrl) {
        // Package 42: TURN is proved by a live Allocate, never syntax alone.
        if (!target.turnSecret) {
          ok = false;
          detail += ' TURN is configured without a sealed TURN secret, so no allocation credential can be proved.';
        } else {
          const cred = turnCredential(target.turnSecret, 'calls-connection-test');
          let turnDetail = '';
          let turnOk = false;
          for (let t = 1; t <= CALL_TEST_MAX_ATTEMPTS; t++) {
            try {
              const probe = await this.probeTurn(target.turnUrl, cred.username, cred.credential);
              turnOk = probe.ok;
              turnDetail = probe.detail;
            } catch (e) {
              turnDetail = e instanceof Error ? e.message : 'TURN probe failed';
            }
            if (turnOk || t === CALL_TEST_MAX_ATTEMPTS) break;
            await new Promise((resolve) => setTimeout(resolve, callTestRetryDelayMs(t)));
          }
          detail += ` ${turnDetail}.`;
          if (!turnOk) {
            ok = false;
            // Dead-letter through the one outbox (IDs only, deduped per
            // exact configuration) so the failure is never silent.
            await this.door.rawDoorR<unknown>(
              Prisma.sql`SELECT calls_turn_probe_dead_letter(${fingerprint}::text, ${turnDetail}::text) AS r`)
              .catch((err: unknown) => { console.warn('[p1] calls.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
          }
        }
      }
    } catch (e) {
      detail = e instanceof ProblemException ? String((e as { detail?: string }).detail ?? e.message)
        : `The LiveKit server could not be reached: ${e instanceof Error ? e.message : 'network error'}`;
    }
    const state = await this.door.rawDoorR<Record<string, unknown>>(
      Prisma.sql`SELECT admin_record_calls_test(${ok}::boolean, ${detail}::text, ${ok ? fingerprint : null}::text) AS r`);
    return { ok, detail, latency_ms: Date.now() - started, fingerprint: ok ? fingerprint : null, config: state };
  }

  /** The effective server: draft values from the screen win, else the stored Settings row. */
  private resolveServer(cfg: CallsStoredConfig | null, draft?: {
    url?: string; api_key?: string; secret?: string; turn_url?: string; turn_secret?: string;
  }): { url: string; httpBase: string; apiKey: string; secret: string; turnUrl: string; turnSecret: string } {
    const url = draft?.url ?? cfg?.url ?? '';
    const apiKey = draft?.api_key ?? cfg?.api_key ?? '';
    let secret = draft?.secret ?? '';
    if (!secret && cfg?.secret_enc) {
      try { secret = decryptSecret(this.encKey(), 'calls:server', cfg.secret_enc).toString('utf8'); }
      catch { throw new ProblemException(500, 'internal_error', { detail: 'The stored call secret cannot be read.' }); }
    }
    const turnUrl = draft?.turn_url ?? cfg?.turn_url ?? '';
    let turnSecret = draft?.turn_secret ?? '';
    if (!turnSecret && cfg?.turn_secret_enc) {
      try { turnSecret = decryptSecret(this.encKey(), 'calls:turn', cfg.turn_secret_enc).toString('utf8'); }
      catch { throw new ProblemException(500, 'internal_error', { detail: 'The stored TURN secret cannot be read.' }); }
    }
    if (!url || !apiKey || !secret) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The call server is not configured yet (Settings > Connect > Calls).' });
    }
    const urlError = cloudCallUrlError(url);
    if (urlError) throw new ProblemException(409, 'invalid_transition', { detail: urlError });
    const turnError = turnUrlError(turnUrl);
    if (turnError) throw new ProblemException(409, 'invalid_transition', { detail: turnError });
    return { url, httpBase: livekitHttpBase(url), apiKey, secret, turnUrl, turnSecret };
  }

  /** The delivered call-invitation log (99956): admin.settings only, IDs-only payloads, newest first. */
  async deliveryLog(limitRaw: string | undefined, cursorRaw?: string): Promise<Record<string, unknown>> {
    const limit = Math.max(1, Number(limitRaw ?? 50) || 50);
    const cursor = cursorRaw && /^\d{4}-\d{2}-\d{2}T[^|]{1,40}\|[0-9a-fA-F-]{36}$/.test(cursorRaw) ? cursorRaw : null;
    if (cursorRaw && !cursor) throw problems.validation([{ path: '/cursor', code: 'invalid', message: 'The delivery-log cursor is invalid.' }]);
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(
        Prisma.sql`SELECT calls_delivery_log(${limit}::int, ${cursor}::text) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Start or return the live call of a conversation. */
  async start(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(startBody, raw);
    try {
      const id = await this.door.rawDoorR<string>(Prisma.sql`SELECT call_start(${b.kind}::text, ${b.ref_id}::uuid) AS r`);
      return this.state(id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async state(id: string): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      return await this.door.rawDoorR<Record<string, unknown>>(Prisma.sql`SELECT call_state(${id}::uuid) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async liveFor(kind: string | undefined, ref: string | undefined): Promise<{ id: string | null }> {
    if (!kind || !['direct', 'channel', 'meeting'].includes(kind) || !ref || !uuidSchema.safeParse(ref).success) {
      throw problems.validation([{ path: '/ref_id', code: 'required', message: 'kind and ref_id are required.' }]);
    }
    const id = await this.door.rawDoorR<string | null>(Prisma.sql`SELECT call_live_for(${kind}::text, ${ref}::uuid) AS r`);
    return { id: id ?? null };
  }

  async end(id: string): Promise<void> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      await this.door.rawDoorR<unknown>(Prisma.sql`SELECT call_end(${id}::uuid) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * Mint the room token for one call. The membership proof is the call_join door in the caller's own transaction;
   * the configuration (with the encrypted secret) is read in a transaction of its own with the signed job context
   * calls_token, the only proof calls_config_for_token accepts without a signed-in admin.
   */
  async token(auth: AuthContext, id: string): Promise<{ token: string; url: string; room: string; ttl_seconds: number; ice_servers: { urls: string; username: string; credential: string }[] }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    let room: string;
    try {
      room = await this.door.rawDoorR<string>(Prisma.sql`SELECT call_join(${id}::uuid) AS r`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
    const cfg = await this.door.ownTransactionDoorR<CallsStoredConfig | null>(
      async (tx) => { await applyContext(tx, jobContext('calls_token')); },
      Prisma.sql`SELECT calls_config_for_token() AS r`);
    const server = this.resolveServer(cfg);
    const name = auth.user.displayName ?? auth.user.id;
    const feats = await this.features();
    const ice_servers = server.turnUrl && server.turnSecret
      ? [{ urls: server.turnUrl, ...turnCredential(server.turnSecret, auth.user.id) }]
      : [];
    return { token: mintCallToken(server.apiKey, server.secret, room, auth.user.id, name, TOKEN_TTL, feats.screen_share === true), url: server.url, room, ttl_seconds: TOKEN_TTL, ice_servers };
  }

  /**
   * The signed LiveKit webhook (9995691): the Authorization JWT must be
   * HS256-signed with the sealed server secret, carry iss = the configured
   * API key, a sha256 claim equal to base64(sha256(raw body)) and a live
   * expiry. Anything else is refused before any state is touched; a valid
   * event is recorded deduped by its LiveKit event id through the signed
   * calls_webhook job door (room_finished ends the ledger call).
   */
  async webhook(authHeader: string | undefined, rawBody: Buffer | undefined): Promise<Record<string, unknown>> {
    const cfg = await this.door.ownTransactionDoorR<CallsStoredConfig | null>(
      async (tx) => { await applyContext(tx, jobContext('calls_token')); },
      Prisma.sql`SELECT calls_config_for_token() AS r`);
    const server = this.resolveServer(cfg);
    const event = verifyLiveKitWebhook(authHeader, rawBody, server.apiKey, server.secret,
      Math.floor(Date.now() / 1000), {
        fields: cfg?.webhook_field_mapping ?? undefined,
        conflict_policy: (cfg?.webhook_conflict_policy as CallsWebhookMapping['conflict_policy']) ?? undefined,
      });
    if (!event) throw new ProblemException(401, 'unauthenticated', { detail: 'The webhook signature is not accepted.' });
    return this.door.ownTransactionDoorR<Record<string, unknown>>(
      async (tx) => { await applyContext(tx, jobContext('calls_webhook')); },
      Prisma.sql`SELECT calls_webhook_record(${event.id}::text, ${event.event}::text, ${event.room}::text, ${event.identity}::text, ${event.egressId}::text) AS r`);
  }

  /**
   * Egress recording (9995691): start/stop the room-composite recording on
   * the configured LiveKit server through the pinned-https server API.
   * Starter/organizer only and only while recording is on (the database
   * door decides); start is idempotent while a recording is live. The
   * output destination is the Egress service's own configured storage
   * (external prerequisite); no env value is read here.
   */
  async egress(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(egressBody, raw);
    let authz: { room: string; egress_id: string | null; status: string | null };
    try {
      authz = await this.door.rawDoorR<{ room: string; egress_id: string | null; status: string | null }>(Prisma.sql`SELECT call_egress_authorize(${id}::uuid) AS r`);
    } catch (e) { throw mapDbError(e) ?? e; }
    if (b.action === 'start' && authz.egress_id && (authz.status === 'active' || authz.status === 'starting')) {
      return { call_id: id, egress_id: authz.egress_id, status: authz.status };
    }
    if (b.action === 'stop' && !authz.egress_id) {
      return { call_id: id, egress_id: null, status: 'ended' };
    }
    const cfg = await this.door.ownTransactionDoorR<CallsStoredConfig | null>(
      async (tx) => { await applyContext(tx, jobContext('calls_token')); },
      Prisma.sql`SELECT calls_config_for_token() AS r`);
    const server = this.resolveServer(cfg);
    const path = b.action === 'start' ? 'StartRoomCompositeEgress' : 'StopEgress';
    const payload = b.action === 'start'
      ? { room_name: authz.room, layout: 'grid', audio_only: false,
          file_outputs: [{ filepath: `calls/${id}.mp4` }] }
      : { egress_id: authz.egress_id };
    let egressId: string | null = authz.egress_id;
    let failure: string | null = null;
    for (let attempt = 1; attempt <= CALL_TEST_MAX_ATTEMPTS; attempt++) {
      let status: number | null = null;
      try {
        const resolved = await this.resolvePinned(`${server.httpBase}/twirp/livekit.Egress/${path}`);
        if ('error' in resolved) throw new Error(`The call server address is not a public address (${resolved.error}).`);
        const res = await this.requestPinned(resolved.target, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${mintCallAdminToken(server.apiKey, server.secret)}` },
          body: JSON.stringify(payload), timeoutMs: 8000, maxResponseBytes: 65536,
        });
        status = res.status;
        if (res.status >= 200 && res.status < 300) {
          try {
            const info = JSON.parse(res.body.toString('utf8')) as { egress_id?: string };
            if (info.egress_id) egressId = info.egress_id;
          } catch { /* the ledger keeps the known id */ }
          failure = null;
          break;
        }
        failure = `LiveKit answered HTTP ${res.status} to ${path}.`;
      } catch (e) {
        failure = e instanceof Error ? e.message : 'network error';
      }
      if (!shouldRetryCallTest(attempt, status)) break;
      await new Promise((resolve) => setTimeout(resolve, callTestRetryDelayMs(attempt)));
    }
    const recordStatus = failure ? 'failed' : b.action === 'start' ? 'active' : 'ended';
    const recorded = await this.door.rawDoorR<Record<string, unknown>>(
      Prisma.sql`SELECT call_egress_record(${id}::uuid, ${egressId}::text, ${recordStatus}::text, ${failure}::text) AS r`);
    if (failure) throw new ProblemException(502, 'service_unavailable', { detail: `The recording could not be ${b.action === 'start' ? 'started' : 'stopped'}: ${failure}` });
    return recorded;
  }
}
