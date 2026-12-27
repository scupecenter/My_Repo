/**
 * Packages 17 + 49 (SMTP / Microsoft Graph / EWS / IMAP / Gmail API): the one
 * pure contract every mail connector shares, so no mail door can bypass the
 * central catalogue, the Test Connection gate, pagination, retry/dead-letter,
 * field mapping, conflict policy or secret scrubbing. This module never
 * touches the network or the database; providers.ts and mailbox.service.ts
 * are its only callers, and every rule here is unit-tested without a server.
 */
import { createHash } from 'node:crypto';

export type MailConnectorProvider = 'smtp' | 'graph' | 'ews' | 'imap' | 'gmail';
export type MailConflictPolicy = 'provider_wins' | 'local_wins' | 'manual' | 'newest';

export interface MailConnectorCatalogEntry {
  /** Central-catalogue key (package 1); the same key the settings screen shows. */
  key: string;
  provider: MailConnectorProvider;
  package: 17 | 49;
  displayName: string;
  displayNameAr: string;
  /** Every connector ships OFF; an admin activates it from Settings only. */
  defaultEnabled: false;
  authType: 'oauth2' | 'password' | 'api_key';
  /** Official hosts the secret/token may ever reach; empty = the admin-entered host, SSRF-pinned. */
  officialHosts: string[];
  requiredFields: string[];
  secretFields: string[];
  scopes: string[];
}

/** The central catalogue rows for packages 17 and 49 — one entry per native
 *  protocol, never a generic adapter standing in for a native one. */
export const MAIL_CONNECTOR_CATALOG: readonly MailConnectorCatalogEntry[] = [
  {
    key: 'smtp', provider: 'smtp', package: 17, displayName: 'Email sending (SMTP / API)',
    displayNameAr: 'إرسال البريد (SMTP)', defaultEnabled: false, authType: 'password',
    officialHosts: [], requiredFields: ['host', 'port', 'tls', 'from'],
    secretFields: ['api_key_or_password'], scopes: [],
  },
  {
    key: 'mail_graph_ews_imap', provider: 'graph', package: 17,
    displayName: 'Microsoft Graph mail', displayNameAr: 'بريد مايكروسوفت (Graph)',
    defaultEnabled: false, authType: 'oauth2',
    officialHosts: ['graph.microsoft.com', 'graph.microsoft.us', 'microsoftgraph.chinacloudapi.cn',
      'login.microsoftonline.com', 'login.microsoftonline.us', 'login.chinacloudapi.cn'],
    requiredFields: ['tenant_id', 'client_id'], secretFields: ['refresh_token'],
    scopes: ['Mail.Read', 'Mail.Send', 'offline_access'],
  },
  {
    key: 'mail_graph_ews_imap', provider: 'ews', package: 17,
    displayName: 'Exchange Web Services (EWS)', displayNameAr: 'بريد Exchange (EWS)',
    defaultEnabled: false, authType: 'password', officialHosts: [],
    requiredFields: ['ews_url', 'username'], secretFields: ['password'], scopes: [],
  },
  {
    key: 'mail_graph_ews_imap', provider: 'imap', package: 17,
    displayName: 'IMAP + SMTP relay', displayNameAr: 'بريد IMAP مع مرحّل SMTP',
    defaultEnabled: false, authType: 'password', officialHosts: [],
    requiredFields: ['host', 'port', 'username', 'smtp_host'],
    secretFields: ['password', 'smtp_password'], scopes: [],
  },
  {
    key: 'gmail', provider: 'gmail', package: 49, displayName: 'Gmail API',
    displayNameAr: 'جيميل (Gmail API)', defaultEnabled: false, authType: 'oauth2',
    officialHosts: ['gmail.googleapis.com', 'oauth2.googleapis.com'],
    requiredFields: ['client_id'], secretFields: ['client_secret', 'refresh_token'],
    scopes: ['https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.modify'],
  },
];

export const mailCatalogEntry = (provider: string): MailConnectorCatalogEntry | null =>
  MAIL_CONNECTOR_CATALOG.find((e) => e.provider === provider) ?? null;

/** Config keys that must never be stored in the non-secret config object. */
const SECRET_CONFIG_KEYS = new Set([
  'secret', 'password', 'smtp_password', 'api_key', 'api_key_or_password',
  'client_secret', 'refresh_token', 'access_token', 'token', 'private_key',
]);

/** Names of secret-shaped keys found in a config object (values never read). */
export function secretKeysInConfig(config: Record<string, unknown>): string[] {
  return Object.keys(config).filter((k) => SECRET_CONFIG_KEYS.has(k.toLowerCase()));
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/**
 * The configuration fingerprint a Test Connection is bound to: provider,
 * address, the whole non-secret config and a one-way hash of the secret.
 * Any later edit — config or secret — changes it and voids the old test.
 * The fingerprint itself contains no secret material.
 */
export function mailConfigFingerprint(input: {
  provider: string;
  emailAddress: string;
  config: Record<string, unknown>;
  secret: string;
  extraSecret?: string | null;
}): string {
  const { _test, ...config } = input.config as Record<string, unknown> & { _test?: unknown };
  void _test;
  return sha256([
    input.provider, input.emailAddress.trim().toLowerCase(), canonical(config),
    sha256(input.secret), sha256(input.extraSecret ?? ''),
  ].join('|')).slice(0, 48);
}

export interface MailTestRecord {
  fingerprint: string;
  status: 'ok' | 'error';
  at: string;
}

export const MAIL_TEST_MAX_AGE_MS = 24 * 3_600_000;

/** The activation gate: a recent, successful test of THIS exact fingerprint. */
export function mailTestGate(
  record: MailTestRecord | null | undefined,
  fingerprint: string,
  now: Date = new Date(),
  maxAgeMs: number = MAIL_TEST_MAX_AGE_MS,
): { ok: boolean; reason: string } {
  if (!record) return { ok: false, reason: 'Run Test Connection before activating this mailbox.' };
  if (record.status !== 'ok') return { ok: false, reason: 'The last Test Connection failed; fix the settings and test again.' };
  if (record.fingerprint !== fingerprint) {
    return { ok: false, reason: 'The settings changed after the last Test Connection; test the current settings again.' };
  }
  const at = Date.parse(record.at);
  if (!Number.isFinite(at) || now.getTime() - at > maxAgeMs || at > now.getTime() + 60_000) {
    return { ok: false, reason: 'The last successful Test Connection is stale; run it again.' };
  }
  return { ok: true, reason: 'Test Connection passed for the current settings.' };
}

/**
 * Full pagination: follow the provider cursor until it ends — there is no
 * 100-item (or any) ceiling on a sync. Messages are deduped by provider id,
 * and a cursor that repeats (a broken provider loop) stops the walk instead
 * of spinning forever.
 */
export async function collectAllPages<T extends { id: string }>(
  fetchPage: (cursor: string | null) => Promise<{ messages: T[]; cursor: string | null; more?: boolean }>,
  startCursor: string | null = null,
): Promise<{ messages: T[]; cursor: string | null; pages: number }> {
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  const messages: T[] = [];
  let cursor = startCursor;
  let pages = 0;
  for (;;) {
    const page = await fetchPage(cursor);
    pages += 1;
    for (const m of page.messages) {
      if (m.id !== '' && !seenIds.has(m.id)) {
        seenIds.add(m.id);
        messages.push(m);
      }
    }
    // more=false: the cursor is the NEXT sync's cursor (Graph deltaLink),
    // not another page of this sync — stop here and keep it for next time.
    if (page.more === false) return { messages, cursor: page.cursor, pages };
    if (page.cursor === null || page.cursor === '') return { messages, cursor: null, pages };
    if (seenCursors.has(page.cursor)) return { messages, cursor: page.cursor, pages };
    seenCursors.add(page.cursor);
    cursor = page.cursor;
  }
}

/** Transient = worth a retry: rate limit, server error, timeout, reset. */
export function isTransientMailError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  if (/\bHTTP (408|425|429|500|502|503|504)\b/.test(text)) return true;
  if (/\b(ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|timed out|timeout|socket hang up)\b/i.test(text)) return true;
  return /\bsmtp (421|450|451|452)\b/i.test(text);
}

export interface MailRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Retry with exponential backoff for transient failures only. A permanent
 * refusal (bad credential, policy, 4xx) is never retried; exhausting the
 * attempts throws the last error so the caller dead-letters the delivery.
 */
export async function withMailRetry<T>(fn: (attempt: number) => Promise<T>, opts: MailRetryOptions = {}): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(opts.maxAttempts ?? 4, 8));
  const base = Math.max(0, opts.baseDelayMs ?? 500);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (e) {
      last = e;
      if (attempt === maxAttempts || !isTransientMailError(e)) throw e;
      await sleep(base * 2 ** (attempt - 1));
    }
  }
  throw last;
}

/** Deterministic idempotency key for one outbound mail of one account. */
export function mailIdempotencyKey(accountId: string, to: string, subject: string, bodyText: string, clientKey?: string): string {
  if (clientKey && /^[A-Za-z0-9._:-]{8,200}$/.test(clientKey)) return clientKey;
  return `mail:${sha256([accountId, to.trim().toLowerCase(), subject, bodyText].join('|')).slice(0, 48)}`;
}

/** Blank every known secret (and bearer/basic credentials) out of a text that
 *  may reach a log, a delivery row or an error answer. Zero secrets out. */
export function scrubMailSecrets(text: string, secrets: readonly (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 3) out = out.split(s).join('***');
  }
  return out
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer ***')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic ***')
    .replace(/((?:password|client_secret|refresh_token|access_token|api[_-]?key|secret)["'\s:=]+)[^"'\s,&}]+/gi, '$1***')
    .slice(0, 1000);
}

export interface MappableMessage {
  id: string;
  folder?: string;
  subject?: string;
  from?: string;
  to?: string[];
  cc?: string[];
  snippet?: string;
  body_text?: string;
  body_html?: string | null;
  received_at?: string;
  is_read?: boolean;
  has_attachments?: boolean;
  thread_id?: string;
  labels?: string[];
  custom_fields?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Field Mapping: admin-declared `provider_field -> local_field` pairs applied
 * to every inbound message, including custom fields (`custom:<key>` lands in
 * custom_fields). Unmapped native fields keep their canonical names; a
 * mapping can never rename the provider id (the dedupe/FK anchor).
 */
export function applyMailFieldMapping<T extends MappableMessage>(
  message: T,
  mapping: Record<string, unknown> | null | undefined,
): T & { custom_fields: Record<string, unknown> } {
  const out: Record<string, unknown> = { ...message };
  const custom: Record<string, unknown> = { ...(message.custom_fields ?? {}) };
  if (mapping && typeof mapping === 'object') {
    for (const [from, toRaw] of Object.entries(mapping)) {
      if (typeof toRaw !== 'string' || from === 'id' || !(from in message)) continue;
      const value = (message as Record<string, unknown>)[from];
      if (toRaw.startsWith('custom:')) {
        const key = toRaw.slice('custom:'.length);
        if (/^[a-z][a-z0-9_]{0,59}$/.test(key)) custom[key] = value;
      } else if (/^[a-z][a-z0-9_]{0,59}$/.test(toRaw) && toRaw !== 'id') {
        out[toRaw] = value;
      }
    }
  }
  out.custom_fields = custom;
  return out as T & { custom_fields: Record<string, unknown> };
}

/**
 * Conflict policy for a message that already exists locally: who wins when
 * the provider copy and the local copy disagree. `manual` keeps the local
 * copy and flags the conflict for a human; `newest` compares timestamps.
 */
export function resolveMailConflict<T extends MappableMessage>(
  local: T,
  incoming: T,
  policy: MailConflictPolicy,
): { message: T; conflict: boolean } {
  const differs = local.subject !== incoming.subject || local.body_text !== incoming.body_text
    || (local.is_read ?? false) !== (incoming.is_read ?? false);
  if (!differs) return { message: { ...local, ...incoming, is_read: Boolean(local.is_read || incoming.is_read) }, conflict: false };
  switch (policy) {
    case 'provider_wins':
      return { message: { ...incoming, is_read: Boolean(local.is_read || incoming.is_read) }, conflict: false };
    case 'local_wins':
      return { message: local, conflict: false };
    case 'newest': {
      const lt = Date.parse(local.received_at ?? '') || 0;
      const it = Date.parse(incoming.received_at ?? '') || 0;
      return { message: it >= lt ? { ...incoming, is_read: Boolean(local.is_read || incoming.is_read) } : local, conflict: false };
    }
    case 'manual':
    default:
      return {
        message: { ...local, custom_fields: { ...(local.custom_fields ?? {}), _conflict: true } },
        conflict: true,
      };
  }
}

export const mailConflictPolicyOf = (value: unknown): MailConflictPolicy =>
  value === 'provider_wins' || value === 'local_wins' || value === 'newest' ? value : 'manual';

/** Gmail raw RFC 822 message, base64url — the native users.messages.send body.
 *  Header injection is refused, and the Message-ID carries the idempotency
 *  key so a retried send is recognisable as the same mail. */
export function gmailRawMessage(input: {
  from: string; to: string; subject: string; bodyText: string; idempotencyKey: string;
}): string {
  for (const [name, v] of [['from', input.from], ['to', input.to], ['subject', input.subject]] as const) {
    if (/[\r\n]/.test(v)) throw new Error(`gmail ${name} must not contain a line break`);
  }
  const mid = `<${sha256(input.idempotencyKey).slice(0, 40)}@mail-connector>`;
  const raw = [
    `From: ${input.from}`, `To: ${input.to}`, `Subject: ${input.subject}`,
    `Message-ID: ${mid}`, `X-Idempotency-Key: ${input.idempotencyKey}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit', '', input.bodyText,
  ].join('\r\n');
  return Buffer.from(raw, 'utf8').toString('base64url');
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
  filename?: string;
}

export interface GmailAttachmentRef { filename: string; content_type: string; attachment_id: string; size: number }
/** Attachment parts of a Gmail payload (filename + attachmentId), for byte download. */
export function gmailAttachmentRefs(part: GmailPart | undefined): GmailAttachmentRef[] {
  if (!part) return [];
  const out: GmailAttachmentRef[] = [];
  if (part.filename && part.body?.attachmentId) {
    out.push({ filename: part.filename, content_type: part.mimeType ?? 'application/octet-stream',
      attachment_id: part.body.attachmentId, size: part.body.size ?? 0 });
  }
  for (const child of part.parts ?? []) out.push(...gmailAttachmentRefs(child));
  return out;
}

function gmailBodyText(part: GmailPart | undefined, mime: string): string {
  if (!part) return '';
  if (part.mimeType === mime && typeof part.body?.data === 'string') {
    return Buffer.from(part.body.data, 'base64url').toString('utf8');
  }
  for (const child of part.parts ?? []) {
    const found = gmailBodyText(child, mime);
    if (found !== '') return found;
  }
  return '';
}

function gmailHasAttachment(part: GmailPart | undefined): boolean {
  if (!part) return false;
  if (part.filename) return true;
  return (part.parts ?? []).some(gmailHasAttachment);
}

/** One Gmail users.messages.get answer -> the canonical local message shape. */
export function parseGmailMessage(raw: Record<string, unknown>): MappableMessage {
  const payload = (raw.payload ?? {}) as GmailPart & { headers?: { name?: string; value?: string }[] };
  const header = (name: string): string =>
    (payload.headers ?? []).find((h) => (h.name ?? '').toLowerCase() === name)?.value ?? '';
  const list = (v: string): string[] => v.split(',').map((s) => s.trim()).filter(Boolean);
  const internal = Number(raw.internalDate ?? 0);
  return {
    id: String(raw.id ?? ''),
    folder: 'inbox',
    subject: header('subject'),
    from: header('from'),
    to: list(header('to')),
    cc: list(header('cc')),
    snippet: typeof raw.snippet === 'string' ? raw.snippet.slice(0, 500) : '',
    body_text: gmailBodyText(payload, 'text/plain'),
    body_html: gmailBodyText(payload, 'text/html') || null,
    received_at: internal > 0 ? new Date(internal).toISOString() : undefined,
    is_read: !(Array.isArray(raw.labelIds) && raw.labelIds.includes('UNREAD')),
    has_attachments: gmailHasAttachment(payload),
    thread_id: typeof raw.threadId === 'string' ? raw.threadId : undefined,
    labels: Array.isArray(raw.labelIds) ? raw.labelIds.filter((x): x is string => typeof x === 'string') : [],
  };
}
