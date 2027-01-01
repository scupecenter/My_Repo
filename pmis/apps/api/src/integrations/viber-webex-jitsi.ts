import { createHmac, timingSafeEqual } from 'node:crypto';

type Json = Record<string, unknown>;

/**
 * Viber / Webex / Jitsi real provider calls (connectors69 rows 9 + 17).
 * Activation only: the admin applies the connector template in Settings,
 * enters the config and the sealed secret (vault-encrypted, never returned),
 * passes the smoke gate and enables; nothing here runs while disabled.
 * Every outbound call goes through the injected pinned-HTTPS transport
 * (resolveWebhookUrl + requestPinnedHttpsBody in the framework service):
 * fixed provider hosts for Viber/Webex, the admin-configured https domain
 * for Jitsi (cloud meet.jit.si or self-hosted). No bare fetch, no env
 * credential, no fabricated link: a meeting/message exists only when the
 * provider answers, and a provider refusal is a clear failure.
 */
export interface ProviderTransport {
  (url: string, init: { method: string; headers: Record<string, string>; body?: string }):
    Promise<{ status: number; json: Json }>;
}

export class ProviderCallError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'ProviderCallError';
    this.status = status;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Parse a provider response body. An empty body is an empty object; a
 * non-JSON body (e.g. the Jitsi domain HTML page, or a proxy error page in
 * front of Viber/Webex) is surfaced verbatim under unparsed_body instead of
 * being silently dropped, so callers fail with the provider's own words.
 */
export function parseProviderJson(body: Buffer | string): Json {
  const text = (typeof body === 'string' ? body : body.toString('utf8')).trim();
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Json
      : { value: parsed };
  } catch (e) {
    return { unparsed_body: text.slice(0, 500),
      parse_error: e instanceof Error ? e.message.slice(0, 200) : 'invalid JSON' };
  }
}

// --------------------------------------------------------------------- Viber
export const VIBER_API = 'https://chatapi.viber.com/pa';

/** What Viber activation still needs; empty means the admin only flips the toggle. */
export function viberMissing(config: Json, secret: string | null): string[] {
  const missing: string[] = [];
  if (!str(config.sender_name)) missing.push('sender_name');
  if (!secret) missing.push('auth_token');
  return missing;
}

/** Viber Bot API send_message body (text message to a subscribed user id). */
export function buildViberMessage(config: Json, receiver: string, text: string): Json {
  return {
    receiver,
    min_api_version: 1,
    sender: { name: str(config.sender_name).slice(0, 28) },
    tracking_data: 'connectors69',
    type: 'text',
    text: text.slice(0, 7000),
  };
}

/**
 * Verify the X-Viber-Content-Signature header: hex HMAC-SHA256 of the raw
 * body keyed with the bot auth token, compared in constant time. Pure.
 */
export function verifyViberSignature(authToken: string, signature: string | undefined, rawBody: Buffer): boolean {
  if (!authToken || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expect = Buffer.from(createHmac('sha256', authToken).update(rawBody).digest('hex'), 'utf8');
  const got = Buffer.from(signature.toLowerCase(), 'utf8');
  return expect.length === got.length && timingSafeEqual(expect, got);
}

/** Send one Viber text message; resolves only on Viber status 0. */
export async function sendViberMessage(
  transport: ProviderTransport, config: Json, authToken: string, receiver: string, text: string,
): Promise<{ message_token: string }> {
  const res = await transport(`${VIBER_API}/send_message`, {
    method: 'POST',
    headers: { 'X-Viber-Auth-Token': authToken, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(buildViberMessage(config, receiver, text)),
  });
  if (res.status < 200 || res.status >= 300 || res.json.status !== 0) {
    throw new ProviderCallError(
      `Viber send_message: ${str(res.json.status_message) || str(res.json.unparsed_body) || `HTTP ${res.status}`}`.slice(0, 200), res.status);
  }
  return { message_token: String(res.json.message_token ?? '') };
}

/** Smoke probe: get_account_info proves the sealed auth token at Viber. */
export async function probeViber(transport: ProviderTransport, authToken: string): Promise<{ name: string }> {
  const res = await transport(`${VIBER_API}/get_account_info`, {
    method: 'POST',
    headers: { 'X-Viber-Auth-Token': authToken, 'content-type': 'application/json', accept: 'application/json' },
    body: '{}',
  });
  if (res.status < 200 || res.status >= 300 || res.json.status !== 0) {
    throw new ProviderCallError(
      `Viber get_account_info: ${str(res.json.status_message) || str(res.json.unparsed_body) || `HTTP ${res.status}`}`.slice(0, 200), res.status);
  }
  return { name: str(res.json.name) };
}

// --------------------------------------------------------------------- Webex
export const WEBEX_API = 'https://webexapis.com/v1';

/** What Webex activation still needs; empty means the admin only flips the toggle. */
export function webexMissing(config: Json, secret: string | null): string[] {
  const missing: string[] = [];
  if (!str(config.host_email)) missing.push('host_email');
  if (!secret) missing.push('access_token');
  return missing;
}

export interface MeetingInput {
  title: string;
  starts_at: string;
  ends_at: string;
  invitees: string[];
}

/** Webex Meetings API create body (scheduled meeting with invitees). */
export function buildWebexMeeting(config: Json, meeting: MeetingInput): Json {
  return {
    title: meeting.title.slice(0, 128),
    start: meeting.starts_at,
    end: meeting.ends_at,
    timezone: str(config.timezone) || 'UTC',
    hostEmail: str(config.host_email),
    invitees: meeting.invitees.map((email) => ({ email, coHost: false })),
    enabledAutoRecordMeeting: config.recording_enabled === true,
    allowFirstUserToBeCoHost: false,
  };
}

/** The created Webex meeting from the provider answer, or null (never fabricated). */
export function parseWebexMeeting(json: Json): { meeting_id: string; join_url: string; meeting_number: string | null } | null {
  const joinUrl = str(json.webLink);
  if (!joinUrl.startsWith('https://')) return null;
  return {
    meeting_id: str(json.id),
    join_url: joinUrl,
    meeting_number: str(json.meetingNumber) || null,
  };
}

/** Create one Webex meeting with the sealed access token. */
export async function createWebexMeeting(
  transport: ProviderTransport, config: Json, accessToken: string, meeting: MeetingInput,
): Promise<{ meeting_id: string; join_url: string; meeting_number: string | null }> {
  const res = await transport(`${WEBEX_API}/meetings`, {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(buildWebexMeeting(config, meeting)),
  });
  const made = res.status >= 200 && res.status < 300 ? parseWebexMeeting(res.json) : null;
  if (!made) {
    throw new ProviderCallError(
      `Webex meetings: ${str(res.json.message) || str(res.json.unparsed_body) || `HTTP ${res.status}`}`.slice(0, 200), res.status);
  }
  return made;
}

/** Smoke probe: people/me proves the sealed access token at Webex. */
export async function probeWebex(transport: ProviderTransport, accessToken: string): Promise<{ email: string }> {
  const res = await transport(`${WEBEX_API}/people/me`, {
    method: 'GET',
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });
  if (res.status < 200 || res.status >= 300) {
    throw new ProviderCallError(`Webex people/me: HTTP ${res.status}`, res.status);
  }
  const emails = Array.isArray(res.json.emails) ? res.json.emails : [];
  return { email: str(emails[0]) };
}

// --------------------------------------------------------------------- Jitsi
/** The configured Jitsi domain (cloud or self-hosted), https only, no path. */
export function jitsiDomain(config: Json): string | null {
  const raw = str(config.base_url) || 'https://meet.jit.si';
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  return u.origin;
}

/** What Jitsi activation still needs; the JWT secret stays optional. */
export function jitsiMissing(config: Json): string[] {
  return jitsiDomain(config) ? [] : ['base_url'];
}

const ROOM_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/;

/** A room name from the title (or the admin room), safe for a Jitsi URL path. */
export function jitsiRoomName(config: Json, room: string | undefined, title: string): string {
  if (room && ROOM_RE.test(room)) return room;
  const prefix = str(config.room_prefix).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  const slug = title.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const name = [prefix, slug || 'meeting'].filter(Boolean).join('-');
  return ROOM_RE.test(name) ? name : `meeting-${name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || 'room'}`;
}

const b64url = (b: Buffer): string => b.toString('base64url');

/**
 * HS256 JWT for a token-secured Jitsi deployment (prosody token auth):
 * iss = app_id, aud = app_id, sub = domain host, room bound, 2 h expiry.
 * Signed with the sealed app secret; the secret itself never leaves here.
 */
export function jitsiJwt(config: Json, appSecret: string, room: string, nowMs: number = Date.now()): string {
  const appId = str(config.app_id);
  const domain = jitsiDomain(config);
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8'));
  const payload = b64url(Buffer.from(JSON.stringify({
    iss: appId, aud: appId, sub: domain ? new URL(domain).hostname : '',
    room, exp: Math.floor(nowMs / 1000) + 7200,
    context: { user: { moderator: true } },
  }), 'utf8'));
  const sig = b64url(createHmac('sha256', appSecret).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

/**
 * The real Jitsi join link on the configured domain. With a sealed app
 * secret + app_id the link carries a room-bound JWT (token-secured
 * self-hosted); without them it is the plain room link (open deployment).
 */
export function buildJitsiMeeting(
  config: Json, appSecret: string | null, room: string | undefined, title: string,
): { room: string; join_url: string; jwt: boolean } {
  const domain = jitsiDomain(config);
  if (!domain) throw new ProviderCallError('Jitsi base_url is not a valid https domain.', null);
  const name = jitsiRoomName(config, room, title);
  const secured = Boolean(appSecret && str(config.app_id));
  const join = `${domain}/${encodeURIComponent(name)}${secured ? `?jwt=${jitsiJwt(config, appSecret as string, name)}` : ''}`;
  return { room: name, join_url: join, jwt: secured };
}
