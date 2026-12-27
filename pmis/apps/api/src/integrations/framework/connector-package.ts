import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CONNECTOR_TEMPLATES } from './connector-templates';

/**
 * Connector packages 2/3/4/51 pure rules. The catalogue itself lives ONLY
 * in connector-templates.ts (the one central catalogue); every entry and
 * package-51 spec below is derived from it, never a parallel list.
 * Package 51 is seven independent connections. Sealed secrets only (never
 * env), fingerprint proof before activation, native pagination followed
 * to exhaustion, native request builders. No secret is ever returned.
 */
export type PaginationStyle =
  | 'nextLink' | 'next_page_token' | 'nextPageToken'
  | 'before_cursor' | 'page' | 'offset' | 'link_header' | 'webhook' | 'none';
export const CONNECTOR_CATALOG_TAB = {
  tab: 2, key: 'messaging', labelEn: 'Messaging & meetings',
  labelAr: 'المراسلة والاجتماعات', defaultEnabled: false,
} as const;
export interface ConnectorPackageEntry {
  key: string; packageNo: number; labelEn: string; labelAr: string;
  defaultEnabled: false; secretFields: string[]; nativeFeatures: string[];
  pagination: PaginationStyle; hosts: string[];
  tab: 2; tabKey: 'messaging'; settingsKey: string; reportKey: string;
  outbox: 'automation_event_outbox'; direction: 'two_way';
  conflictPolicy: 'manual'; fieldMapping: true;
}
export const CONNECTOR_PACKAGES: ConnectorPackageEntry[] = CONNECTOR_TEMPLATES
  .filter((t) => t.package_no !== undefined && [2, 3, 4, 51].includes(t.package_no))
  .map((t) => ({
    key: t.key, packageNo: t.package_no!, labelEn: t.display_name,
    labelAr: t.label_ar ?? t.display_name, defaultEnabled: false as const,
    secretFields: [...t.secret_fields], nativeFeatures: [...(t.native_features ?? [])],
    pagination: (t.pagination ?? 'none') as PaginationStyle,
    hosts: [...(t.hosts ?? [])], tab: 2 as const, tabKey: 'messaging' as const,
    settingsKey: t.settings_key ?? `integrations.${t.key}`,
    reportKey: t.report_key ?? `connector_${t.key}`,
    outbox: 'automation_event_outbox' as const, direction: 'two_way' as const,
    conflictPolicy: 'manual' as const, fieldMapping: true as const,
  }));
export const connectorPackage = (key: string): ConnectorPackageEntry | null =>
  CONNECTOR_PACKAGES.find((p) => p.key === key) ?? null;

export const EXTRA_MESSAGING_PROVIDERS = [
  'discord', 'mattermost', 'rocket_chat', 'webex', 'jitsi', 'viber', 'signal',
] as const;
export type ExtraMessagingProvider = (typeof EXTRA_MESSAGING_PROVIDERS)[number];
/** Independent connection kind per provider (own row/secret/proof/delete). */
export const extraMessagingKind = (provider: ExtraMessagingProvider): string =>
  `extra_${provider}`;
export interface ExtraMessagingSpec {
  provider: ExtraMessagingProvider; kind: string; labelEn: string; labelAr: string;
  configFields: string[]; secretFields: string[]; pagination: PaginationStyle;
  host: string | null; nativeFeatures: string[];
}
export const EXTRA_MESSAGING_SPECS = Object.fromEntries(
  EXTRA_MESSAGING_PROVIDERS.map((provider) => {
    const t = CONNECTOR_TEMPLATES.find((x) => x.key === extraMessagingKind(provider))!;
    return [provider, {
      provider, kind: t.key, labelEn: t.display_name, labelAr: t.label_ar ?? t.display_name,
      configFields: [...t.required_config], secretFields: [...t.secret_fields],
      pagination: (t.pagination ?? 'none') as PaginationStyle,
      host: t.hosts?.[0] ?? null, nativeFeatures: [...(t.native_features ?? [])],
    } satisfies ExtraMessagingSpec];
  }),
) as Record<ExtraMessagingProvider, ExtraMessagingSpec>;
export const extraMessagingSpec = (v: unknown): ExtraMessagingSpec | null =>
  typeof v === 'string' && v in EXTRA_MESSAGING_SPECS
    ? EXTRA_MESSAGING_SPECS[v as ExtraMessagingProvider] : null;

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const trimSlash = (v: string): string => v.replace(/\/+$/, '');

/** What extra-messaging activation still needs; empty means data-complete. */
export function extraMessagingMissing(config: Json, env: Json): string[] {
  const spec = extraMessagingSpec(config.messaging_provider);
  if (!spec) return ['messaging_provider'];
  const missing: string[] = [];
  for (const f of spec.configFields) if (!str(config[f])) missing.push(f);
  for (const f of spec.secretFields) if (!str(env[f])) missing.push(f);
  if (spec.configFields.includes('server_url') && str(config.server_url)
    && !/^https:\/\/[^/\s]+/.test(str(config.server_url))) missing.push('server_url');
  return missing;
}

export interface NativeRequest {
  method: 'GET' | 'POST'; url: string;
  headers: Record<string, string>; body?: string;
}
/** Native send request for one extra-messaging provider (pure builder; the
 *  caller sends it through the pinned-SSRF transport). Null when incomplete. */
export function extraMessagingSendRequest(
  config: Json, env: Json, title: string, text: string,
): NativeRequest | null {
  if (extraMessagingMissing(config, env).length) return null;
  const spec = extraMessagingSpec(config.messaging_provider)!;
  const message = [title, text].filter(Boolean).join('\n').slice(0, 2000);
  const json = { 'Content-Type': 'application/json' };
  switch (spec.provider) {
    case 'discord': return { method: 'POST', headers: { ...json, Authorization: `Bot ${str(env.bot_token)}` },
      url: `https://discord.com/api/v10/channels/${encodeURIComponent(str(config.channel_id))}/messages`,
      body: JSON.stringify({ content: message }) };
    case 'mattermost': return { method: 'POST', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: `${trimSlash(str(config.server_url))}/api/v4/posts`,
      body: JSON.stringify({ channel_id: str(config.channel_id), message }) };
    case 'rocket_chat': return { method: 'POST',
      headers: { ...json, 'X-Auth-Token': str(env.auth_token), 'X-User-Id': str(config.sender) },
      url: `${trimSlash(str(config.server_url))}/api/v1/chat.postMessage`,
      body: JSON.stringify({ roomId: str(config.room_id), text: message }) };
    case 'webex': return { method: 'POST', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: 'https://webexapis.com/v1/messages',
      body: JSON.stringify({ roomId: str(config.room_id), text: message }) };
    case 'jitsi': return { method: 'GET', headers: {},
      url: jitsiJoinUrl(config, env, title || str(config.sender) || 'Guest') };
    case 'viber': return { method: 'POST', headers: { ...json, 'X-Viber-Auth-Token': str(env.auth_token) },
      url: 'https://chatapi.viber.com/pa/send_message',
      body: JSON.stringify({ receiver: str(config.channel), type: 'text', text: message,
        sender: { name: str(config.sender).slice(0, 28) } }) };
    case 'signal': return { method: 'POST',
      headers: { ...json, ...(str(env.auth_token) ? { Authorization: `Bearer ${str(env.auth_token)}` } : {}) },
      url: `${trimSlash(str(config.server_url))}/v2/send`,
      body: JSON.stringify({ message, number: str(config.sender), recipients: [str(config.channel)] }) };
  }
}
/** Native identity/channel probe used as Test Connection (posts no message
 *  except Jitsi, whose room page is the probe). */
export function extraMessagingTestRequest(config: Json, env: Json): NativeRequest | null {
  if (extraMessagingMissing(config, env).length) return null;
  const spec = extraMessagingSpec(config.messaging_provider)!;
  const json = { Accept: 'application/json' };
  switch (spec.provider) {
    case 'discord': return { method: 'GET', headers: { ...json, Authorization: `Bot ${str(env.bot_token)}` },
      url: `https://discord.com/api/v10/channels/${encodeURIComponent(str(config.channel_id))}` };
    case 'mattermost': return { method: 'GET', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: `${trimSlash(str(config.server_url))}/api/v4/users/me` };
    case 'rocket_chat': return { method: 'GET',
      headers: { ...json, 'X-Auth-Token': str(env.auth_token), 'X-User-Id': str(config.sender) },
      url: `${trimSlash(str(config.server_url))}/api/v1/me` };
    case 'webex': return { method: 'GET', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: 'https://webexapis.com/v1/people/me' };
    case 'jitsi': return { method: 'GET', headers: json,
      url: `${trimSlash(str(config.server_url))}/config.js` };
    case 'viber': return { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Viber-Auth-Token': str(env.auth_token) },
      url: 'https://chatapi.viber.com/pa/get_account_info', body: '{}' };
    case 'signal': return { method: 'GET',
      headers: { ...json, ...(str(env.auth_token) ? { Authorization: `Bearer ${str(env.auth_token)}` } : {}) },
      url: `${trimSlash(str(config.server_url))}/v1/accounts` };
  }
}
/** One inbound list page request (native pagination); null when the provider
 *  has no list API (Jitsi/Viber/Signal are send-only here, stated plainly). */
export function extraMessagingListRequest(
  config: Json, env: Json, cursor: string | null,
): NativeRequest | null {
  if (extraMessagingMissing(config, env).length) return null;
  const spec = extraMessagingSpec(config.messaging_provider)!;
  const json = { Accept: 'application/json' };
  switch (spec.provider) {
    case 'discord': return { method: 'GET', headers: { ...json, Authorization: `Bot ${str(env.bot_token)}` },
      url: `https://discord.com/api/v10/channels/${encodeURIComponent(str(config.channel_id))}/messages?limit=100`
        + (cursor ? `&before=${encodeURIComponent(cursor)}` : '') };
    case 'mattermost': return { method: 'GET', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: `${trimSlash(str(config.server_url))}/api/v4/channels/${encodeURIComponent(str(config.channel_id))}/posts`
        + `?page=${cursor ? Number(cursor) || 0 : 0}&per_page=60` };
    case 'rocket_chat': return { method: 'GET',
      headers: { ...json, 'X-Auth-Token': str(env.auth_token), 'X-User-Id': str(config.sender) },
      url: `${trimSlash(str(config.server_url))}/api/v1/channels.messages?roomId=${encodeURIComponent(str(config.room_id))}`
        + `&count=100&offset=${cursor ? Number(cursor) || 0 : 0}` };
    case 'webex': return { method: 'GET', headers: { ...json, Authorization: `Bearer ${str(env.bot_token)}` },
      url: cursor && /^https:\/\/webexapis\.com\//.test(cursor) ? cursor
        : `https://webexapis.com/v1/messages?roomId=${encodeURIComponent(str(config.room_id))}&max=100` };
    case 'viber': return { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Viber-Auth-Token': str(env.auth_token) },
      url: 'https://chatapi.viber.com/pa/get_online',
      body: JSON.stringify({ ids: [str(config.channel)] }) };
    case 'signal': return { method: 'GET',
      headers: { ...json, ...(str(env.auth_token) ? { Authorization: `Bearer ${str(env.auth_token)}` } : {}) },
      url: `${trimSlash(str(config.server_url))}/v1/receive/${encodeURIComponent(str(config.sender))}` };
    case 'jitsi': return null; // inbound is the signed webhook door (pagination 'webhook')
  }
}
/** Items + next cursor of one inbound list page, per provider shape. The
 *  Mattermost cursor is the next page number, derived by the caller from the
 *  page it asked for; here a full page signals one more page exists. */
export function extraMessagingPage(
  provider: ExtraMessagingProvider, body: unknown, linkHeader?: string | null,
): { items: Json[]; next: string | null } {
  const arr = (v: unknown): Json[] =>
    (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') as Json[] : []);
  if (provider === 'discord') {
    const items = arr(body);
    const last = items[items.length - 1];
    return { items, next: items.length >= 100 && typeof last?.id === 'string' ? last.id : null };
  }
  const b = (body && typeof body === 'object' ? body : {}) as Json;
  if (provider === 'mattermost') {
    const posts = (b.posts && typeof b.posts === 'object' ? b.posts : {}) as Json;
    const order = Array.isArray(b.order) ? b.order.filter((x) => typeof x === 'string') as string[] : [];
    const items = order.map((id) => posts[id]).filter((x) => x && typeof x === 'object') as Json[];
    return { items, next: items.length >= 60 ? 'more' : null };
  }
  if (provider === 'rocket_chat') {
    const items = arr(b.messages);
    const total = typeof b.total === 'number' ? b.total : 0;
    const offset = typeof b.offset === 'number' ? b.offset : 0;
    return { items, next: offset + items.length < total ? String(offset + items.length) : null };
  }
  if (provider === 'webex') {
    const items = arr(b.items);
    const m = /<([^>]+)>;\s*rel="next"/.exec(linkHeader ?? '');
    const next = m?.[1];
    return { items, next: next && /^https:\/\/webexapis\.com\//.test(next) ? next : null };
  }
  if (provider === 'signal') {
    const raw = arr(body).length ? arr(body) : arr(b.messages);
    const items = raw.map((m) => {
      const env = (m.envelope && typeof m.envelope === 'object' ? m.envelope : {}) as Json;
      const data = (env.dataMessage && typeof env.dataMessage === 'object' ? env.dataMessage : {}) as Json;
      return { ...m, id: String(env.timestamp ?? m.timestamp ?? ''),
        text: typeof data.message === 'string' ? data.message : null,
        author: env.sourceNumber ?? env.source ?? null };
    }).filter((m) => m.id);
    return { items, next: null };
  }
  if (provider === 'viber') {
    return { items: arr(b.users), next: null };
  }
  if (provider === 'jitsi') {
    const items = arr(b.events).length ? arr(b.events) : (Object.keys(b).length ? [b] : []);
    const next = typeof b.next_cursor === 'string' && b.next_cursor ? b.next_cursor : null;
    return { items, next };
  }
  return { items: [], next: null };
}

/** Delivery log on the ONE automation_event_outbox: dedupe identity and the
 *  pending/done/dead status derived from the shared retry/DLQ decision. */
export const connectorDeliveryDedupe = (kind: string, event: string, id: string): string =>
  `${kind}:${event}:${id}`.slice(0, 200);
export function connectorDeliveryStatus(input: {
  http: number | null; attempt: number; maxAttempts?: number; retryAfterSeconds?: number | null;
}): 'done' | 'pending' | 'dead' {
  if (input.http !== null && input.http >= 200 && input.http < 300) return 'done';
  const d = retryDecision(input);
  return d.action === 'retry' ? 'pending' : 'dead';
}
export const canonicalConfig = (v: unknown): string => canonical(v);
const canonical = (v: unknown): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Json;
  return `{${Object.keys(o).filter((k) => !k.startsWith('_') && o[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
};
export const ACTIVATION_PROOF_TTL_MS = 10 * 60 * 1000;
export const ACTIVATION_PROOF_KEY = '_activation_proof';
const proofMac = (key: Buffer, kind: string, config: Json, secret: string, exp: number): string =>
  createHmac('sha256', key)
    .update(['connector-activation-proof-v1', kind, canonical(config), secret, String(exp)].join('\n'))
    .digest('hex');
export function activationProof(key: Buffer, kind: string, config: Json, secret: string, exp: number): Json {
  return { v: 1, exp, mac: proofMac(key, kind, config, secret, exp) };
}
export function activationProofValid(
  key: Buffer, proof: unknown, kind: string, config: Json, secret: string, now = Date.now(),
): boolean {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return false;
  const { v, exp, mac } = proof as { v?: unknown; exp?: unknown; mac?: unknown };
  if (v !== 1 || typeof exp !== 'number' || !Number.isFinite(exp) || typeof mac !== 'string') return false;
  if (exp <= now || exp - now > ACTIVATION_PROOF_TTL_MS + 5 * 60 * 1000) return false;
  const expected = Buffer.from(proofMac(key, kind, config, secret, exp), 'hex');
  const given = Buffer.from(mac, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
/** Short non-secret fingerprint shown to the admin/log (never the proof). */
export const proofFingerprint = (proof: Json): string =>
  createHash('sha256').update(String(proof.mac ?? '')).digest('hex').slice(0, 16);
/** Config copy with every server-only proof entry removed (never returned). */
export function withoutActivationProof(config: Json): Json {
  const out: Json = {};
  for (const [k, v] of Object.entries(config)) if (!k.startsWith('_')) out[k] = v;
  return out;
}

/** Follow native pagination inbound: deduped by id, loop-safe, page-capped;
 *  a repeated cursor stops instead of spinning. */
export async function collectPages<T extends Json>(
  fetchPage: (cursor: string | null) => Promise<{ items: T[]; next: string | null }>,
  idOf: (item: T) => string, maxPages = Number.POSITIVE_INFINITY,
): Promise<{ items: T[]; pages: number; truncated: boolean }> {
  const seen = new Set<string>(); const items: T[] = []; const cursors = new Set<string>();
  let cursor: string | null = null; let pages = 0;
  while (pages < maxPages) {
    const page = await fetchPage(cursor); pages += 1;
    for (const item of page.items) {
      const id = idOf(item);
      if (!seen.has(id)) { seen.add(id); items.push(item); }
    }
    if (!page.next) return { items, pages, truncated: false };
    if (page.next === cursor || cursors.has(page.next)) return { items, pages, truncated: true };
    cursors.add(page.next); cursor = page.next;
  }
  return { items, pages, truncated: true };
}
export const nextCursorOf = (style: PaginationStyle, body: Json): string | null => {
  const s = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  if (style === 'next_page_token') return s(body.next_page_token);
  if (style === 'nextPageToken') return s(body.nextPageToken);
  if (style === 'nextLink') return s(body['@odata.nextLink']);
  return null;
};

/** Retry/DLQ: 429/503/5xx retry with capped Retry-After/backoff; other 4xx
 *  are permanent; after maxAttempts the delivery is dead-lettered (logged). */
export function retryDecision(input: {
  http: number | null; attempt: number; maxAttempts?: number; retryAfterSeconds?: number | null;
}): { action: 'retry' | 'dead_letter' | 'permanent'; delaySeconds: number } {
  const max = input.maxAttempts ?? 5;
  const retryable = input.http === null || input.http === 429 || input.http === 503
    || (input.http >= 500 && input.http < 600);
  if (!retryable) return { action: 'permanent', delaySeconds: 0 };
  if (input.attempt >= max) return { action: 'dead_letter', delaySeconds: 0 };
  const backoff = Math.min(3600, 30 * 2 ** Math.max(0, input.attempt - 1));
  const delay = input.retryAfterSeconds != null
    ? Math.min(3600, Math.max(1, input.retryAfterSeconds)) : backoff;
  return { action: 'retry', delaySeconds: delay };
}
export const dedupeKey = (kind: string, raw: Buffer | string): string =>
  createHash('sha256').update(kind).update('\n').update(raw).digest('hex');
/** Log-safe copy: secret-bearing keys are dropped at every depth. */
export function redactForLog(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactForLog);
  if (!v || typeof v !== 'object') return v;
  const out: Json = {};
  for (const [k, val] of Object.entries(v as Json)) {
    if (/secret|token|password|authorization|webhook_url|api_key/i.test(k)) continue;
    out[k] = redactForLog(val);
  }
  return out;
}
/** Literal SSRF screen before the pinned-address transport. */
export function literalHostRefused(raw: string): string | null {
  let u: URL; try { u = new URL(raw); } catch { return 'not a URL'; }
  if (u.protocol !== 'https:') return 'https only';
  if (u.username || u.password) return 'embedded credentials refused';
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return 'internal host refused';
  if (/^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    || h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
    return 'private address refused';
  }
  return null;
}

/** Field Mapping + conflict policy (packages 2/3/4/51): the admin maps a
 *  local field to a provider dotted path (custom fields included, e.g.
 *  summary -> description, email -> user_email); unmapped fields keep the
 *  provider default. Conflict policy: manual/local_wins never overwrite an
 *  existing local row, external_wins applies the provider copy. */
export type ConflictPolicy = 'manual' | 'external_wins' | 'local_wins';
export const conflictPolicyOf = (config: Json): ConflictPolicy =>
  config.conflict_policy === 'external_wins' || config.conflict_policy === 'local_wins'
    ? config.conflict_policy : 'manual';
export const conflictDecision = (policy: ConflictPolicy, exists: boolean): 'apply' | 'skip' =>
  !exists || policy === 'external_wins' ? 'apply' : 'skip';
/** Provider message identity of an inbound record (Teams/51), capped; null
 *  when the provider sent none (the signed-bytes hash is the identity then). */
export function externalMessageId(record: Json): string | null {
  for (const k of ['external_id', 'message_id', 'id']) {
    const v = record[k];
    if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()
      && String(v).trim().length <= 200) return String(v).trim();
  }
  return null;
}
/** Inbound dedupe key under the conflict policy: manual/local_wins dedupe on
 *  identity alone (an edited provider copy never overwrites), external_wins
 *  dedupes on identity+content (identical replay still dedupes, an edited
 *  copy is applied as the winning version). */
export const inboundDedupeKey = (policy: ConflictPolicy, identity: string, contentHash: string): string =>
  policy === 'external_wins' ? `${identity}:${contentHash}` : identity;
export function applyFieldMapping(record: Json, mapping: unknown): Json {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return record;
  const out: Json = { ...record };
  for (const [local, path] of Object.entries(mapping as Json)) {
    if (typeof path !== 'string' || !path || local.startsWith('_')) continue;
    let v: unknown = record;
    for (const part of path.split('.')) {
      if (!v || typeof v !== 'object' || part === '__proto__' || part === 'constructor') { v = undefined; break; }
      v = (v as Json)[part];
    }
    if (v !== undefined) out[local] = v;
  }
  return out;
}

/** Report Center / export rows (no secret material): one row per package. */
export function connectorReportRows(
  states: Record<string, { enabled: boolean; lastTestOk?: boolean | null; deadLetters?: number }>,
): Json[] {
  return CONNECTOR_PACKAGES.map((p) => ({
    package_no: p.packageNo, key: p.key, label_en: p.labelEn, label_ar: p.labelAr,
    enabled: states[p.key]?.enabled === true, default_enabled: false,
    last_test_ok: states[p.key]?.lastTestOk ?? null,
    dead_letters: states[p.key]?.deadLetters ?? 0,
    pagination: p.pagination, native_features: p.nativeFeatures.join(','),
    tab: p.tab, tab_key: p.tabKey, settings_key: p.settingsKey,
    report_key: p.reportKey, outbox: p.outbox,
  }));
}
/** Mobile surface: status only, ar/en labels, never a secret or proof. */
export function connectorMobileStatus(
  states: Record<string, { enabled: boolean }>, lang: 'ar' | 'en',
): Json[] {
  return CONNECTOR_PACKAGES.map((p) => ({
    key: p.key, label: lang === 'ar' ? p.labelAr : p.labelEn,
    enabled: states[p.key]?.enabled === true,
  }));
}

/** Jitsi signed join URL: HS256 JWT (app_id + sealed jwt_secret) when the
 *  admin configured JWT auth; a plain room URL otherwise. The secret never
 *  leaves the server except inside the signed token the guest presents. */
export function jitsiJoinUrl(config: Json, env: Json, displayName: string): string {
  const base = `${trimSlash(str(config.server_url))}/${encodeURIComponent(str(config.room_id))}`;
  const appId = str(config.app_id); const secret = str(env.jwt_secret);
  if (!appId || !secret) return base;
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({
    aud: appId, iss: appId, sub: new URL(str(config.server_url)).hostname,
    room: str(config.room_id), iat: now, exp: now + 3600,
    context: { user: { name: displayName.slice(0, 80),
      moderator: config.moderator === true } },
  });
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${base}?jwt=${head}.${body}.${sig}`;
}
/** Native webhook registration request (Viber set_webhook with the sealed
 *  webhook secret as its auth token header is not a thing: Viber signs
 *  callbacks with the auth token; the admin callback URL is registered
 *  here). Null for providers whose webhook is configured in their console. */
export function extraMessagingWebhookRequest(
  config: Json, env: Json, callbackUrl: string,
): NativeRequest | null {
  const spec = extraMessagingSpec(config.messaging_provider);
  if (!spec || !/^https:\/\/[^/\s]+/.test(callbackUrl)) return null;
  if (spec.provider === 'viber') return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Viber-Auth-Token': str(env.auth_token) },
    url: 'https://chatapi.viber.com/pa/set_webhook',
    body: JSON.stringify({ url: callbackUrl,
      event_types: ['delivered', 'seen', 'failed', 'subscribed', 'unsubscribed', 'message'],
      send_name: true, send_photo: false }),
  };
  if (spec.provider === 'signal') return {
    method: 'GET',
    headers: { Accept: 'application/json',
      ...(str(env.auth_token) ? { Authorization: `Bearer ${str(env.auth_token)}` } : {}) },
    url: `${trimSlash(str(config.server_url))}/v1/groups/${encodeURIComponent(str(config.sender))}`,
  };
  return null;
}
/** Viber broadcast to the configured receivers (native broadcast_message). */
export function viberBroadcastRequest(
  config: Json, env: Json, receivers: string[], text: string,
): NativeRequest | null {
  if (extraMessagingSpec(config.messaging_provider)?.provider !== 'viber'
    || !receivers.length || receivers.length > 300) return null;
  return { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Viber-Auth-Token': str(env.auth_token) },
    url: 'https://chatapi.viber.com/pa/broadcast_message',
    body: JSON.stringify({ broadcast_list: receivers, type: 'text',
      text: text.slice(0, 7000), sender: { name: str(config.sender).slice(0, 28) } }) };
}
