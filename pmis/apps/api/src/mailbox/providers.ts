/**
 * M5 (migration 2200) + packages 17/49 (migration 999688): the provider-agnostic mailbox interface and its native
 * adapters. A mailbox row carries `provider` (graph | ews | imap | gmail) and the non-secret `config`; the token or
 * password stays in the definer-only secret store and
 * reaches the adapter as plaintext only inside the API process, never through the database.
 *
 *   - graph: Microsoft Graph per-user OAuth (delegated Mail.Read Mail.Send). `config` holds tenant_id and client_id;
 *     the secret is the OAuth refresh token of the owner. Sync uses the delta endpoint so a cursor comes back.
 *   - ews: on-prem Exchange Web Services over HTTPS with basic auth. `config` holds ews_url and username; the secret
 *     is the password. Sync lists the newest inbox items (no subscription: the sync is on demand).
 *   - imap: on-prem IMAP over TLS (node:tls). `config` holds host, port, tls and username; the secret is the password.
 *   - gmail: Gmail API (package 49). `config` holds client_id; the sealed envelope holds the refresh token and the
 *     client secret. Every call goes to the official Google hosts through the pinned-https door.
 *
 * Every adapter implements the same three calls: check, fetch (returns provider messages and an optional cursor) and
 * send. The service sanitizes and stores through the database doors; the adapters never touch the database.
 */

import { request as httpsRequest } from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { isIP, type LookupFunction } from 'node:net';
import { isBlockedAddress } from '../integrations/pinned-https';
import { mailHostAllowlisted as mailHostAllowlistedShared } from '../common/host-allowlist';
import { hostAllowlisted, isBlockedAddress, requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { gmailAttachmentRefs, gmailRawMessage, parseGmailMessage, scrubMailSecrets } from './mail-connector';

export interface MailboxAccountShape {
  id: string;
  provider: string;
  email_address: string;
  config: Record<string, unknown>;
}

export interface ProviderMessage {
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
  attachments?: ProviderAttachment[];
  thread_id?: string;
  labels?: string[];
  custom_fields?: Record<string, unknown>;
}

interface ProviderFetch {
  messages: ProviderMessage[];
  cursor: string | null;
  /** false = cursor belongs to the next sync (Graph deltaLink), not a next page. */
  more?: boolean;
}

export interface MailProvider {
  /** A cheap reachability + credential check (connect). Throws with a one-line reason. */
  check(): Promise<{ historyId?: string } | void>;
  fetch(cursor: string | null, limit: number): Promise<ProviderFetch>;
  send(to: string, subject: string, bodyText: string, idempotencyKey?: string): Promise<string>;
}


/** IMAP BODYSTRUCTURE carries an attachment part (disposition attachment or a named non-text part). */
export function imapHasAttachments(structure: string): boolean {
  return parseImapAttachments(structure).length > 0;
}


export interface ProviderAttachment {
  filename: string;
  content_type: string;
  size: number;
  sha256: string;
  content_b64: string;
}

/** One attachment part of an IMAP BODYSTRUCTURE, with its fetch section. */
export interface ImapAttachmentPart {
  section: string;
  filename: string;
  content_type: string;
  encoding: string;
  size: number;
}

type SExpr = string | null | SExpr[];

/** Minimal BODYSTRUCTURE s-expression parser (quoted strings, NIL, numbers, lists). */
function parseSExpr(src: string): SExpr {
  let i = 0;
  const skip = () => { while (i < src.length && /\s/.test(src[i]!)) i += 1; };
  const parse = (): SExpr => {
    skip();
    if (src[i] === '(') {
      i += 1;
      const out: SExpr[] = [];
      for (;;) {
        skip();
        if (i >= src.length || src[i] === ')') { i += 1; return out; }
        out.push(parse());
      }
    }
    if (src[i] === '"') {
      i += 1;
      let s = '';
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) i += 1;
        s += src[i]; i += 1;
      }
      i += 1;
      return s;
    }
    const start = i;
    while (i < src.length && !/[\s()]/.test(src[i]!)) i += 1;
    const atom = src.slice(start, i);
    return atom === 'NIL' || atom === '' ? null : atom;
  };
  return parse();
}

const strAt = (v: SExpr, idx: number): string => {
  const x = Array.isArray(v) ? v[idx] : null;
  return typeof x === 'string' ? x : '';
};
function paramOf(params: SExpr, key: string): string {
  if (!Array.isArray(params)) return '';
  for (let i = 0; i + 1 < params.length; i += 2) {
    if (typeof params[i] === 'string' && (params[i] as string).toLowerCase() === key
      && typeof params[i + 1] === 'string') return params[i + 1] as string;
  }
  return '';
}

/**
 * Attachment parts of a BODYSTRUCTURE: disposition "attachment", or a
 * filename/name on a non-text part that is not inline. Inline images
 * (disposition inline) are not attachments — that was the false positive.
 * Section numbers follow IMAP part numbering (multipart children 1..n,
 * nested multipart 1.1, 1.2, ...; a single-part message is section 1).
 */
export function parseImapAttachments(structure: string): ImapAttachmentPart[] {
  const root = parseSExpr(structure);
  const out: ImapAttachmentPart[] = [];
  const walk = (node: SExpr, section: string): void => {
    if (!Array.isArray(node) || node.length === 0) return;
    if (Array.isArray(node[0])) {
      // multipart: children until the subtype string
      let child = 0;
      for (const part of node) {
        if (!Array.isArray(part)) break;
        child += 1;
        walk(part, section === '' ? String(child) : `${section}.${child}`);
      }
      return;
    }
    const type = strAt(node, 0).toLowerCase();
    const subtype = strAt(node, 1).toLowerCase();
    if (!type || type === 'multipart') return;
    const params = node[2] ?? null;
    const encoding = (strAt(node, 5) || '7bit').toLowerCase();
    const size = Number(strAt(node, 6)) || 0;
    // disposition is the first list/string after size (text parts carry a
    // line count first); scan the tail for ("attachment"|"inline" ...)
    let disposition = '';
    let filename = '';
    for (let i = 7; i < node.length; i += 1) {
      const el = node[i];
      if (Array.isArray(el) && typeof el[0] === 'string'
        && ['attachment', 'inline'].includes((el[0] as string).toLowerCase())) {
        disposition = (el[0] as string).toLowerCase();
        filename = paramOf(el[1] ?? null, 'filename');
        break;
      }
      if (typeof el === 'string' && ['attachment', 'inline'].includes(el.toLowerCase())) {
        disposition = el.toLowerCase();
        break;
      }
    }
    filename = filename || paramOf(params, 'name');
    const isAttachment = disposition === 'attachment'
      || (disposition !== 'inline' && filename !== '' && type !== 'text');
    if (isAttachment) {
      out.push({ section: section === '' ? '1' : section,
        filename: filename || `attachment-${section || '1'}`,
        content_type: `${type}/${subtype || 'octet-stream'}`, encoding, size });
    }
  };
  walk(root, '');
  return out;
}

/** Decode one fetched IMAP part body to its real bytes. */
export function decodeImapPart(raw: string, encoding: string): Buffer {
  const enc = encoding.toLowerCase();
  if (enc === 'base64') return Buffer.from(raw.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') {
    const bytes: number[] = [];
    const text = raw.replace(/=\r?\n/g, '');
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3))) {
        bytes.push(Number.parseInt(text.slice(i + 1, i + 3), 16));
        i += 2;
      } else bytes.push(text.charCodeAt(i) & 0xff);
    }
    return Buffer.from(bytes);
  }
  return Buffer.from(raw, 'utf8');
}

/** Gmail Pub/Sub push envelope: {message:{data:base64({emailAddress,historyId}),messageId}}. */
export function parsePubSubPush(body: unknown): { email: string; historyId: string; messageId: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const message = (body as Record<string, unknown>).message as Record<string, unknown> | undefined;
  if (!message || typeof message.data !== 'string') return null;
  try {
    const decoded = JSON.parse(Buffer.from(message.data, 'base64').toString('utf8')) as Record<string, unknown>;
    const email = typeof decoded.emailAddress === 'string' ? decoded.emailAddress.trim().toLowerCase() : '';
    const historyId = typeof decoded.historyId === 'string' || typeof decoded.historyId === 'number'
      ? String(decoded.historyId) : '';
    if (!email.includes('@') || !/^\d+$/.test(historyId)) return null;
    return { email, historyId,
      messageId: typeof message.messageId === 'string' ? message.messageId : `gmail-push:${email}:${historyId}` };
  } catch { return null; }
}

/** Gmail history.list path (watch/history sync, package 49), page-token paginated. */
export function gmailHistoryPath(startHistoryId: string, pageToken?: string | null): string {
  const q = new URLSearchParams({ startHistoryId, historyTypes: 'messageAdded', maxResults: '100' });
  if (pageToken) q.set('pageToken', pageToken);
  return `/users/me/history?${q.toString()}`;
}

/** Message ids added by a Gmail history page, deduped in order. */
export function parseGmailHistoryIds(payload: Record<string, unknown>): string[] {
  const out: string[] = [];
  const history = Array.isArray(payload.history) ? payload.history : [];
  for (const h of history) {
    const rec = (h ?? {}) as Record<string, unknown>;
    const added = Array.isArray(rec.messagesAdded) ? rec.messagesAdded : [];
    for (const a of added) {
      const id = ((a as Record<string, unknown>)?.message as Record<string, unknown>)?.id;
      if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    }
    const msgs = Array.isArray(rec.messages) ? rec.messages : [];
    for (const m of msgs) {
      const id = (m as Record<string, unknown>)?.id;
      if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    }
  }
  return out;
}

const UA = 'pmis-mailbox/1.0';

const MAX_RESPONSE_BYTES = 10_000_000;
const MAIL_TIMEOUT_MS = 15_000;

/** Exact hosts the operator allowlisted for legitimate on-prem mail servers (MAIL_HOST_ALLOWLIST via APP_CONFIG). */
function mailHostAllowlisted(host: string): boolean { return mailHostAllowlistedShared(host); }
/**
 * Exact hosts a System Admin allowlisted in Settings (security.mail_host_allowlist,
 * default empty/OFF; carrier #4511) for legitimate on-prem mail servers. The list is
 * passed in by the service, read live per connection — never the environment.
 */
export function mailHostAllowlisted(host: string, allowlist: readonly string[] = []): boolean {
  return hostAllowlisted(host, allowlist);
}

/** Attachment bounds shared by every provider: exceeding them fails the sync
 * visibly (cursor never advances) instead of silently dropping bytes. */
const MAIL_ATTACHMENT_MAX_COUNT = 20;
const MAIL_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
function checkedAttachment(filename: string, contentType: string, bytes: Buffer): ProviderAttachment {
  if (bytes.length === 0) throw new Error(`mail attachment ${filename} arrived empty; sync stopped, nothing was dropped silently`);
  if (bytes.length > MAIL_ATTACHMENT_MAX_BYTES) throw new Error(`mail attachment ${filename} is over 10 MB; sync stopped, nothing was dropped silently`);
  return { filename: filename.slice(0, 255), content_type: contentType, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), content_b64: bytes.toString('base64') };
function checkedAttachmentCount(count: number): void {
  if (count > MAIL_ATTACHMENT_MAX_COUNT) {
    throw new Error(`mail message carries ${count} attachments (limit ${MAIL_ATTACHMENT_MAX_COUNT}); sync stopped, nothing was dropped silently`);
  }

/** One address rule for every outbound connection: the BlockList-style parser of the webhook guard judges v4-mapped (::ffff:7f00:1 too), NAT64 and 6to4 forms by their embedded IPv4. */
export function isPrivateAddress(address: string): boolean {
  return isBlockedAddress(address);
}

interface ResolvedMailHost { address: string; family: number }

/**
 * SSRF guard: a mail.self user supplies ews_url/host/smtp_host. Resolve once, refuse loopback/private/link-local/
 * metadata/reserved targets unless the exact host is admin-allowlisted, and return the validated addresses so the
 * connection can be pinned to them (no DNS-rebinding window between check and connect).
 */
async function resolveMailHost(host: string, allowlist: readonly string[] = []): Promise<ResolvedMailHost[]> {
  const { lookup } = await import('node:dns/promises');
  const addrs: ResolvedMailHost[] = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : (await lookup(host, { all: true, verbatim: true })).map((x) => ({ address: x.address, family: x.family }));
  if (addrs.length === 0) throw new Error('mail host did not resolve');
  if (!mailHostAllowlisted(host, allowlist) && (host.toLowerCase() === 'localhost' || addrs.some((x) => isPrivateAddress(x.address)))) {
    throw new Error('mail host is not allowed');
  }
  return addrs;
}

function pinnedLookup(addrs: ResolvedMailHost[]): LookupFunction {
  return ((_hostname: string, options: { all?: boolean }, callback: (err: Error | null, address?: unknown, family?: number) => void) => {
    if (options?.all) callback(null, addrs);
    else callback(null, addrs[0]!.address, addrs[0]!.family);
  }) as LookupFunction;
}

const OFFICIAL_MAIL_HOSTS = new Set([
  'graph.microsoft.com', 'graph.microsoft.us', 'microsoftgraph.chinacloudapi.cn',
  'login.microsoftonline.com', 'login.microsoftonline.us', 'login.chinacloudapi.cn',
  'gmail.googleapis.com', 'oauth2.googleapis.com',
]);

/**
 * Every provider HTTP call: official host only, resolved once and pinned
 * (SSRF / DNS-rebinding defence), redirects never followed, the answer capped,
 * and an error carries the status only — never a body that could echo a secret.
 */
async function httpJson(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !OFFICIAL_MAIL_HOSTS.has(u.hostname)) {
    throw new Error(`mail provider host is not allowed: ${u.hostname}`);
  }
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`mail provider host refused: ${resolved.error}`);
  const headers: Record<string, string> = { 'User-Agent': UA };
  for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k] = v;
  const r = await requestPinnedHttpsBody(resolved.target, {
    method: init.method ?? 'GET', headers,
    body: typeof init.body === 'string' ? init.body : undefined,
    timeoutMs: MAIL_TIMEOUT_MS, maxResponseBytes: MAX_RESPONSE_BYTES,
  });
  const text = r.body.toString('utf8');
  if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}: mail provider refused the call`);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/** graph: exchange the refresh token for an access token, then call the Graph v1.0 endpoints. */
class GraphProvider implements MailProvider {
  private token: string | null = null;
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`graph config is missing ${key}`);
    return v.trim();
  }

  private cloud(): { authority: string; graph: string } {
    const c = typeof this.acc.config.cloud === 'string' ? this.acc.config.cloud : 'global';
    if (c === 'us_gov') return { authority: 'https://login.microsoftonline.us', graph: 'https://graph.microsoft.us' };
    if (c === 'china') return { authority: 'https://login.chinacloudapi.cn', graph: 'https://microsoftgraph.chinacloudapi.cn' };
    return { authority: 'https://login.microsoftonline.com', graph: 'https://graph.microsoft.com' };
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const tenant = this.cfg('tenant_id');
    const body = new URLSearchParams({
      client_id: this.cfg('client_id'),
      grant_type: 'refresh_token',
      refresh_token: this.secret,
      scope: `${this.cloud().graph}/Mail.Read ${this.cloud().graph}/Mail.Send offline_access`,
    });
    const r = await httpJson(`${this.cloud().authority}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (typeof r.access_token !== 'string') throw new Error('graph: no access token in the answer');
    this.token = r.access_token;
    return this.token;
  }

  private async api(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const t = await this.accessToken();
    return httpJson(`${this.cloud().graph}/v1.0${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
  }

  async check(): Promise<void> {
    await this.api('/me/mailboxSettings');
  }

  async fetch(cursor: string | null, limit: number): Promise<ProviderFetch> {
    const top = Math.min(Math.max(limit, 1), 50);
    if (cursor !== null && !cursor.startsWith('/me/')) throw new Error('graph cursor is not allowed');
    const path = cursor ?? `/me/mailFolders/inbox/messages/delta?$top=${top}&$select=id,subject,from,toRecipients,ccRecipients,bodyPreview,body,receivedDateTime,isRead,hasAttachments`;
    const r = await this.api(path);
    const items = Array.isArray(r.value) ? (r.value as Record<string, unknown>[]) : [];
    const messages: ProviderMessage[] = items.map((m) => {
      const from = (m.from as { emailAddress?: { address?: string } } | undefined)?.emailAddress?.address ?? '';
      const rcpts = (k: string): string[] =>
        (Array.isArray(m[k]) ? (m[k] as { emailAddress?: { address?: string } }[]) : []).map((x) => x.emailAddress?.address ?? '').filter((x) => x !== '');
      const body = (m.body as { contentType?: string; content?: string } | undefined) ?? {};
      return {
        id: String(m.id ?? ''),
        folder: 'inbox',
        subject: typeof m.subject === 'string' ? m.subject : '',
        from,
        to: rcpts('toRecipients'),
        cc: rcpts('ccRecipients'),
        snippet: typeof m.bodyPreview === 'string' ? m.bodyPreview.slice(0, 500) : '',
        body_text: body.contentType === 'text' ? String(body.content ?? '') : '',
        body_html: body.contentType === 'html' ? String(body.content ?? '') : null,
        received_at: typeof m.receivedDateTime === 'string' ? m.receivedDateTime : undefined,
        is_read: m.isRead === true,
        has_attachments: m.hasAttachments === true,
      };
    });
    // Real attachment bytes (no silent loss): every hasAttachments message
    // downloads its non-inline attachments; a missing/oversize/item
    // attachment fails the sync visibly so the delta cursor never advances
    // past bytes that were not stored.
    for (const m of messages) {
      if (!m.has_attachments) continue;
      const attachments: ProviderAttachment[] = [];
      let path: string | null = `/me/messages/${encodeURIComponent(m.id)}/attachments?$select=id,name,contentType,size,isInline,contentBytes`;
      while (path !== null) {
        const page: Record<string, unknown> = await this.api(path);
        const items = Array.isArray(page.value) ? (page.value as Record<string, unknown>[]) : [];
        for (const a of items) {
          if (a.isInline === true) continue;
          const name = typeof a.name === 'string' && a.name !== '' ? a.name : 'attachment';
          if (typeof a.contentBytes !== 'string' || a.contentBytes === '') {
            throw new Error(`graph attachment ${name} has no downloadable bytes; sync stopped, nothing was dropped silently`);
          }
          attachments.push(checkedAttachment(name,
            typeof a.contentType === 'string' && a.contentType !== '' ? a.contentType : 'application/octet-stream',
            Buffer.from(a.contentBytes, 'base64')));
          checkedAttachmentCount(attachments.length);
        }
        const next = page['@odata.nextLink'];
        path = typeof next === 'string' && next.startsWith(`${this.cloud().graph}/v1.0/me/`)
          ? next.replace(`${this.cloud().graph}/v1.0`, '') : null;
      }
      m.attachments = attachments;
      m.has_attachments = attachments.length > 0;
    }
    const strip = (v: unknown): string | null => typeof v === 'string' && v.startsWith(`${this.cloud().graph}/v1.0/me/`) ? v.replace(`${this.cloud().graph}/v1.0`, '') : null;
    // Pagination first: a nextLink means more pages of THIS sync; the deltaLink
    // is only the cursor for the next sync once every page was read.
    const nextLink = strip(r['@odata.nextLink']);
    const delta = strip(r['@odata.deltaLink']);
    return { messages, cursor: nextLink ?? delta, more: nextLink !== null };
  }

  async send(to: string, subject: string, bodyText: string, idempotencyKey?: string): Promise<string> {
    await this.api('/me/sendMail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: { subject, body: { contentType: 'text', content: bodyText }, toRecipients: [{ emailAddress: { address: to } }], ...(idempotencyKey ? { internetMessageHeaders: [{ name: 'X-Idempotency-Key', value: idempotencyKey }] } : {}) },
        saveToSentItems: true,
      }),
    });
    return 'queued by graph';
  }
}

/** ews: the smallest useful Exchange Web Services client (FindItem + SendItem as SOAP over HTTPS, basic auth). */
class EwsProvider implements MailProvider {
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string, private readonly allowlist: readonly string[] = []) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`ews config is missing ${key}`);
    return v.trim();
  }

  private async soap(action: string, body: string): Promise<string> {
    const url = this.cfg('ews_url');
    const user = this.cfg('username');
    const auth = Buffer.from(`${user}:${this.secret}`).toString('base64');
    const envelope = `<?xml version="1.0" encoding="utf-8"?>` +
      `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types">` +
      `<soap:Header><t:RequestServerVersion Version="Exchange2013"/></soap:Header><soap:Body>${body}</soap:Body></soap:Envelope>`;
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('ews_url must be https without credentials');
    if (u.port !== '' && u.port !== '443' && !mailHostAllowlisted(u.hostname, this.allowlist)) throw new Error('ews_url port is 443');
    const addrs = await resolveMailHost(u.hostname, this.allowlist);
    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = httpsRequest({
        protocol: 'https:', hostname: u.hostname, port: u.port === '' ? 443 : Number(u.port),
        path: `${u.pathname}${u.search}`, method: 'POST', lookup: pinnedLookup(addrs),
        servername: isIP(u.hostname) ? undefined : u.hostname, rejectUnauthorized: true, timeout: MAIL_TIMEOUT_MS,
        headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(envelope), Authorization: `Basic ${auth}`, SOAPAction: action, 'User-Agent': UA },
      }, (res) => {
        const chunks: Buffer[] = []; let total = 0;
        res.on('data', (d: Buffer) => { total += d.byteLength; if (total > MAX_RESPONSE_BYTES) { req.destroy(new Error('mail provider answer is too large')); return; } chunks.push(d); });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error('ews: timed out')));
      req.on('error', reject);
      req.end(envelope);
    });
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}: ${text.slice(0, 200)}`);
    if (/<m:ResponseCode>\s*Error/i.test(text)) {
      const m = /<m:MessageText>([^<]*)<\/m:MessageText>/.exec(text);
      throw new Error(`ews: ${m?.[1] ?? 'the server refused the call'}`.slice(0, 300));
    }
    return text;
  }

  async check(): Promise<void> {
    await this.soap('GetFolder', `<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape></m:FolderShape><m:FolderIds><t:DistinguishedFolderId Id="inbox"/></m:FolderIds></m:GetFolder>`);
  }

  async fetch(cursor: string | null, limit: number): Promise<ProviderFetch> {
    const n = Math.min(Math.max(limit, 1), 50);
    const offset = cursor !== null && /^ews:\d+$/.test(cursor) ? Number(cursor.slice(4)) : 0;
    const xml = await this.soap(
      'FindItem',
      `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>` +
        `<t:FieldURI FieldURI="item:Subject"/><t:FieldURI FieldURI="item:DateTimeReceived"/><t:FieldURI FieldURI="message:From"/>` +
        `<t:FieldURI FieldURI="message:ToRecipients"/><t:FieldURI FieldURI="message:CcRecipients"/><t:FieldURI FieldURI="item:IsRead"/>` +
        `<t:FieldURI FieldURI="item:HasAttachments"/><t:FieldURI FieldURI="item:Preview"/><t:FieldURI FieldURI="item:TextBody"/></t:AdditionalProperties></m:ItemShape>` +
        `<m:IndexedPageItemView MaxEntriesReturned="${n}" Offset="${offset}" BasePoint="Beginning"/><m:ParentFolderIds><t:DistinguishedFolderId Id="inbox"/></m:ParentFolderIds></m:FindItem>`,
    );
    const messages: ProviderMessage[] = [];
    const re = /<t:Message>([\s\S]*?)<\/t:Message>/g;
    let m: RegExpExecArray | null;
    const unesc = (v: string): string => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
    const tag = (src: string, t: string): string => unesc(new RegExp(`<t:${t}[^>]*>([^<]*)</t:${t}>`).exec(src)?.[1] ?? '');
    const mailboxes = (src: string, t: string): string[] => {
      const sec = new RegExp(`<t:${t}>([\\s\\S]*?)</t:${t}>`).exec(src)?.[1] ?? '';
      return [...sec.matchAll(/<t:EmailAddress>([^<]*)<\/t:EmailAddress>/g)].map((x) => x[1] ?? '').filter((x) => x !== '');
    };
    while ((m = re.exec(xml)) !== null) {
      const row = m[1] ?? '';
      messages.push({
        id: tag(row, 'ItemId"') || (new RegExp(`<t:ItemId Id="([^"]*)"`).exec(row)?.[1] ?? ''),
        folder: 'inbox',
        subject: tag(row, 'Subject'),
        from: mailboxes(row, 'From')[0] ?? '',
        to: mailboxes(row, 'ToRecipients'),
        cc: mailboxes(row, 'CcRecipients'),
        snippet: tag(row, 'Preview').slice(0, 500),
        body_text: tag(row, 'TextBody'),
        body_html: null,
        received_at: tag(row, 'DateTimeReceived') || undefined,
        is_read: tag(row, 'IsRead') === 'true',
        has_attachments: tag(row, 'HasAttachments') === 'true',
      });
    }
    // Real attachment bytes (no silent loss): HasAttachments items resolve
    // their attachment ids with GetItem, then GetAttachment downloads each
    // non-inline file; anything missing/oversize fails the sync visibly.
    for (const m of messages) {
      if (!m.has_attachments) continue;
      if (!m.id) throw new Error('ews message with attachments has no ItemId; sync stopped, nothing was dropped silently');
      const escId = m.id.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const itemXml = await this.soap('GetItem',
        `<m:GetItem><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties><t:FieldURI FieldURI="item:Attachments"/></t:AdditionalProperties></m:ItemShape>` +
        `<m:ItemIds><t:ItemId Id="${escId}"/></m:ItemIds></m:GetItem>`);
      const attachments: ProviderAttachment[] = [];
      for (const am of itemXml.matchAll(/<t:FileAttachment>([\s\S]*?)<\/t:FileAttachment>/g)) {
        const row = am[1] ?? '';
        if (tag(row, 'IsInline') === 'true') continue;
        const name = tag(row, 'Name') || 'attachment';
        const attId = /<t:AttachmentId Id="([^"]*)"/.exec(row)?.[1] ?? '';
        if (!attId) throw new Error(`ews attachment ${name} has no AttachmentId; sync stopped, nothing was dropped silently`);
        const escAtt = attId.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const attXml = await this.soap('GetAttachment',
          `<m:GetAttachment><m:AttachmentShape/><m:AttachmentIds><t:AttachmentId Id="${escAtt}"/></m:AttachmentIds></m:GetAttachment>`);
        const content = /<t:Content>([A-Za-z0-9+/=\s]+)<\/t:Content>/.exec(attXml)?.[1]?.replace(/\s/g, '') ?? '';
        if (!content) throw new Error(`ews attachment ${name} arrived without bytes; sync stopped, nothing was dropped silently`);
        attachments.push(checkedAttachment(name, tag(row, 'ContentType') || 'application/octet-stream',
          Buffer.from(content, 'base64')));
        checkedAttachmentCount(attachments.length);
      }
      if (/<t:ItemAttachment>/.test(itemXml)) {
        throw new Error('ews item attachment cannot be stored as file bytes; sync stopped, nothing was dropped silently');
      }
      m.attachments = attachments;
      m.has_attachments = attachments.length > 0;
    }
    const totalAttr = /TotalItemsInView="(\d+)"/.exec(xml)?.[1];
    const total = totalAttr ? Number(totalAttr) : offset + messages.length;
    const nextOffset = offset + messages.length;
    return { messages, cursor: messages.length > 0 && nextOffset < total ? `ews:${nextOffset}` : null };
  }

  async send(to: string, subject: string, bodyText: string): Promise<string> {
    const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    await this.soap(
      'CreateItem',
      `<m:CreateItem MessageDisposition="SendAndSaveCopy"><m:SavedItemFolderId><t:DistinguishedFolderId Id="sentitems"/></m:SavedItemFolderId>` +
        `<m:Items><t:Message><t:Subject>${esc(subject)}</t:Subject><t:Body BodyType="Text">${esc(bodyText)}</t:Body>` +
        `<t:ToRecipients><t:Mailbox><t:EmailAddress>${esc(to)}</t:EmailAddress></t:Mailbox></t:ToRecipients></t:Message></m:Items></m:CreateItem>`,
    );
    return 'sent by ews';
  }
}

/** imap: a minimal IMAP4rev1 client over TLS (LOGIN, SELECT, FETCH, APPEND-less send is left to the relay). */
class ImapProvider implements MailProvider {
  constructor(private readonly acc: MailboxAccountShape, private readonly secret: string, private readonly smtpSecret: string | null = null, private readonly allowlist: readonly string[] = []) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`imap config is missing ${key}`);
    return v.trim();
  }

  private async session<T>(fn: (talk: (cmd: string) => Promise<string>) => Promise<T>): Promise<T> {
    const tls = await import('node:tls');
    const host = this.cfg('host');
    const port = Number(this.acc.config.port ?? 993);
    if (![993, 995].includes(port)) throw new Error('imap config: port is 993 or 995');
    const addrs = await resolveMailHost(host, this.allowlist);
    const sock = tls.connect({ host, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: true, timeout: MAIL_TIMEOUT_MS, lookup: pinnedLookup(addrs) });
    sock.on('timeout', () => sock.destroy(new Error('imap: timed out')));
    let buf = '';
    const waiters: { ok: (v: string) => void; bad: (e: Error) => void; tag: string }[] = [];
    sock.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      if (buf.length > MAX_RESPONSE_BYTES) { sock.destroy(new Error('imap: answer is too large')); return; }
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (!w) continue;
        const idx = buf.indexOf(`\n${w.tag} `);
        if (idx >= 0 || buf.startsWith(`${w.tag} `)) {
          const chunk = buf;
          buf = '';
          waiters.splice(i, 1);
          const line = chunk.slice(Math.max(idx, 0)).split('\n').find((l) => l.startsWith(`${w.tag} `)) ?? '';
          if (/\sOK(\s|$)/.test(line)) w.ok(chunk);
          else w.bad(new Error(`imap: ${line.slice(0, 200)}`));
        }
      }
    });
    sock.on('error', (e: Error) => {
      for (const w of waiters.splice(0)) w.bad(e);
    });
    let seq = 0;
    const talk = (cmd: string): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        const tag = `A${String(++seq).padStart(3, '0')}`;
        waiters.push({ ok: resolve, bad: reject, tag });
        sock.write(`${tag} ${cmd}\r\n`);
      });
    try {
      await new Promise<void>((resolve, reject) => {
        const onData = (d: Buffer): void => {
          if (d.toString('utf8').includes('OK')) {
            sock.off('data', onData);
            resolve();
          }
        };
        sock.on('data', onData);
        sock.on('error', reject);
      });
      const q = (v: string): string => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      await talk(`LOGIN ${q(this.cfg('username'))} ${q(this.secret)}`);
      return await fn(talk);
    } finally {
      sock.end();
    }
  }

  async check(): Promise<void> {
    await this.session(async (talk) => {
      await talk('SELECT INBOX');
    });
  }

  async fetch(cursor: string | null, limit: number): Promise<ProviderFetch> {
    return this.session(async (talk) => {
      const sel = await talk('SELECT INBOX');
      const selWords = sel.split(/\s+/);
      const existsAt = selWords.findIndex((w) => w.toUpperCase() === 'EXISTS');
      const total = existsAt > 0 && /^\d+$/.test(selWords[existsAt - 1]!) ? Number(selWords[existsAt - 1]) : 0;
      const messages: ProviderMessage[] = [];
      if (total === 0) return { messages, cursor: null };
      const n = Math.min(Math.max(limit, 1), 50);
      // Cursor = the highest sequence still unread by this sync; each page
      // walks older mail until sequence 1, so no page size caps the sync.
      const top = cursor !== null && /^imap:\d+$/.test(cursor) ? Math.min(total, Number(cursor.slice(5))) : total;
      if (top < 1) return { messages, cursor: null };
      const from = Math.max(1, top - n + 1);
      const raw = await talk(`FETCH ${from}:${top} (UID FLAGS ENVELOPE BODYSTRUCTURE BODY[TEXT]<0.20000>)`);
      const parts = raw.split(/\n\* \d+ FETCH /).filter((x) => x.trim() !== '');
      for (const p of parts) {
        const env = /ENVELOPE \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const fields: string[] = [];
        const re = /"((?:[^"\\]|\\.)*)"|NIL/g;
        let mm: RegExpExecArray | null;
        while ((mm = re.exec(env)) !== null) fields.push(mm[1] ?? '');
        const body = /BODY\[TEXT\]<0>\s*\{?\d*\}?\r?\n([\s\S]*)/i.exec(p)?.[1] ?? '';
        const flags = /FLAGS \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const uid = /\bUID (\d+)/i.exec(p)?.[1] ?? (/^\s*(\d+)/.exec(p)?.[1] ?? `${total}`);
        // Real attachment bytes: parse BODYSTRUCTURE, then BODY.PEEK each
        // attachment section (bounded count/size) and decode it. The flag
        // below is true only when bytes actually arrived.
        const attachments: ProviderAttachment[] = [];
        const bsAt = p.toUpperCase().indexOf('BODYSTRUCTURE ');
        if (bsAt < 0 || !/^\d+$/.test(uid)) {
          throw new Error('imap FETCH answer carries no BODYSTRUCTURE/UID; sync stopped, attachments were not dropped silently');
        }
        {
          let depth = 0; let end = -1;
          for (let i = bsAt + 'BODYSTRUCTURE '.length; i < p.length; i += 1) {
            if (p[i] === '(') depth += 1;
            else if (p[i] === ')') { depth -= 1; if (depth === 0) { end = i + 1; break; } }
          }
          const structure = end > 0 ? p.slice(bsAt + 'BODYSTRUCTURE '.length, end) : '';
          if (structure === '') throw new Error('imap BODYSTRUCTURE did not parse; sync stopped, attachments were not dropped silently');
          const attParts = parseImapAttachments(structure);
          checkedAttachmentCount(attParts.length);
          for (const part of attParts) {
            if (part.size > MAIL_ATTACHMENT_MAX_BYTES) {
              throw new Error(`imap attachment ${part.filename} is over 10 MB; sync stopped, nothing was dropped silently`);
            }
            const fetched = await talk(`UID FETCH ${uid} (BODY.PEEK[${part.section}])`);
            const literal = /\{(\d+)\}\r?\n/.exec(fetched);
            let rawPart = '';
            if (literal) {
              const start = (literal.index ?? 0) + literal[0].length;
              rawPart = fetched.slice(start, start + Number(literal[1]));
            } else {
              rawPart = fetched.split(/\r?\n/).filter((l) => !l.startsWith('*') && !/^A\d+ /.test(l)).join('\n');
            }
            attachments.push(checkedAttachment(part.filename, part.content_type,
              decodeImapPart(rawPart, part.encoding)));
          }
          if (imapHasAttachments(structure) && attachments.length !== attParts.length) {
            throw new Error('imap attachments did not all arrive; sync stopped, nothing was dropped silently');
          }
        }
        messages.push({
          id: `imap:uid:${uid}`,
          folder: 'inbox',
          subject: fields[1] ?? '',
          from: fields[2] ?? '',
          to: (fields[3] ?? '') === '' ? [] : [fields[3] ?? ''],
          cc: (fields[4] ?? '') === '' ? [] : [fields[4] ?? ''],
          snippet: body.replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500),
          body_text: body.slice(0, 100000),
          body_html: null,
          received_at: fields[0] ? new Date(fields[0]).toISOString() : undefined,
          is_read: flags.includes('\\Seen'),
          has_attachments: attachments.length > 0,
          attachments,
        });
      }
      return { messages, cursor: from > 1 ? `imap:${from - 1}` : null };
    });
  }

  /** IMAP reads mail; sending goes over SMTP (config smtp_host/smtp_port/smtp_tls; smtp_username and the optional separate SMTP password of the envelope). */
  async send(to: string, subject: string, bodyText: string): Promise<string> {
    const host = typeof this.acc.config.smtp_host === 'string' ? this.acc.config.smtp_host.trim() : '';
    if (host === '') throw new Error('imap: sending needs the SMTP relay of the account (config smtp_host), set it in Settings → Mail');
    const port = Number(this.acc.config.smtp_port ?? 587);
    const mode = typeof this.acc.config.smtp_tls === 'string' ? this.acc.config.smtp_tls : 'starttls';
    if (!['none', 'starttls', 'tls'].includes(mode)) throw new Error('imap config: smtp_tls is none, starttls or tls');
    const allowlisted = mailHostAllowlisted(host, this.allowlist);
    if (mode === 'none' && !allowlisted) throw new Error('imap config: smtp_tls none needs an admin-allowlisted host');
    const allowedPorts = allowlisted ? [25, 465, 587] : mode === 'tls' ? [465] : [587];
    if (!allowedPorts.includes(port)) throw new Error(`imap config: smtp_port is ${allowedPorts.join(' or ')}`);
    const addrs = await resolveMailHost(host, this.allowlist);
    const user = typeof this.acc.config.smtp_username === 'string' && this.acc.config.smtp_username.trim() !== '' ? this.acc.config.smtp_username.trim() : this.cfg('username');
    const pass = this.smtpSecret ?? this.secret;
    const from = this.acc.email_address;
    const esc = (v: string): string => v.replace(/[\r\n]+/g, ' ').trim();
    const id = `<${Date.now()}.${randomUUID()}@pmis-mailbox>`;
    const data = [
      `From: ${esc(from)}`, `To: ${esc(to)}`, `Subject: ${esc(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', bodyText,
    ].join('\r\n');
    // dot-escaping: a line that starts with a dot gets one more (RFC 5321 §4.5.2)
    const payload = data.split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n') + '\r\n.\r\n';
    const b64 = (v: string): string => Buffer.from(v, 'utf8').toString('base64');

    const net = await import('node:net');
    const tls = await import('node:tls');
    type Sock = import('node:net').Socket | import('node:tls').TLSSocket;
    let sock: Sock;
    let buf = '';
    // Read one reply: continuation lines ("250-...") share the code of the last line ("250 ..."), which ends the reply.
    const readReply = (): Promise<string> =>
      new Promise<string>((resolve, reject) => {
        let reply = '';
        const onErr = (e: Error): void => reject(e);
        const poll = (): void => {
          for (;;) {
            const i = buf.indexOf('\r\n');
            if (i < 0) break;
            const l = buf.slice(0, i);
            buf = buf.slice(i + 2);
            reply += l + ' ';
            if (!/^\d{3}-/.test(l)) {
              sock.off('error', onErr);
              resolve(reply.trim());
              return;
            }
          }
          setImmediate(poll);
        };
        sock.once('error', onErr);
        poll();
      });
    const expect = async (want: number[], what: string): Promise<void> => {
      const r = await readReply();
      if (!want.includes(Number(r.slice(0, 3)))) throw new Error(`smtp ${what}: ${r.slice(0, 200)}`);
    };
    const cmd = async (c: string, want: number[], what: string): Promise<void> => {
      sock.write(c + '\r\n');
      await expect(want, what);
    };
    const onData = (d: Buffer): void => {
      buf += d.toString('utf8');
      if (buf.length > MAX_RESPONSE_BYTES) sock.destroy(new Error('smtp: answer is too large'));
    };
    sock = await new Promise<Sock>((resolve, reject) => {
      const s: Sock = mode === 'tls'
        ? tls.connect({ host, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: true, timeout: MAIL_TIMEOUT_MS, lookup: pinnedLookup(addrs) })
        : net.connect({ host, port, timeout: MAIL_TIMEOUT_MS, lookup: pinnedLookup(addrs) });
      s.on('timeout', () => s.destroy(new Error('smtp: timed out')));
      s.once('error', reject);
      s.on('data', onData);
      s.once(mode === 'tls' ? 'secureConnect' : 'connect', () => {
        s.off('error', reject);
        resolve(s);
      });
    });
    try {
      await expect([220], 'greeting');
      await cmd(`EHLO pmis-mailbox`, [250], 'ehlo');
      if (mode === 'starttls') {
        await cmd('STARTTLS', [220], 'starttls');
        // Wrap the live socket; the plain one stops feeding the buffer (its bytes are now TLS records).
        (sock as import('node:net').Socket).removeListener('data', onData);
        sock = await new Promise<Sock>((resolve, reject) => {
          const secure = tls.connect({ socket: sock as import('node:net').Socket, servername: isIP(host) ? undefined : host, rejectUnauthorized: true, timeout: MAIL_TIMEOUT_MS }, () => {
            secure.off('error', reject);
            resolve(secure);
          });
          secure.once('error', reject);
          secure.on('data', onData);
        });
        await cmd(`EHLO pmis-mailbox`, [250], 'ehlo after starttls');
      }
      await cmd('AUTH LOGIN', [334], 'auth');
      await cmd(b64(user), [334], 'auth user');
      await cmd(b64(pass), [235], 'auth password');
      await cmd(`MAIL FROM:<${from}>`, [250], 'mail from');
      await cmd(`RCPT TO:<${to}>`, [250, 251], 'rcpt to');
      await cmd('DATA', [354], 'data');
      sock.write(payload);
      await expect([250], 'send');
      await cmd('QUIT', [221], 'quit');
    } finally {
      sock.end();
    }
    return 'sent by smtp';
  }
}

/**
 * gmail (package 49): the native Gmail API. The sealed envelope holds the
 * refresh token (main secret) and the OAuth client secret; config holds only
 * client_id. Token exchange goes to oauth2.googleapis.com and mail calls to
 * gmail.googleapis.com, both through the pinned-https door; no other host
 * ever sees either secret.
 */
class GmailProvider implements MailProvider {
  private token: string | null = null;
  constructor(
    private readonly acc: MailboxAccountShape,
    private readonly refreshToken: string,
    private readonly clientSecret: string | null,
  ) {}

  private cfg(key: string): string {
    const v = this.acc.config[key];
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`gmail config is missing ${key}`);
    return v.trim();
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    if (!this.clientSecret) throw new Error('gmail: the client secret is missing; connect the mailbox again');
    const body = new URLSearchParams({
      client_id: this.cfg('client_id'),
      client_secret: this.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
    });
    const r = await httpJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (typeof r.access_token !== 'string') throw new Error('gmail: no access token in the answer');
    this.token = r.access_token;
    return this.token;
  }

  private async api(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const t = await this.accessToken();
    return httpJson(`https://gmail.googleapis.com/gmail/v1${path}`, {
      ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` },
    });
  }

  async check(): Promise<{ historyId?: string }> {
    const profile = await this.api('/users/me/profile');
    const email = typeof profile.emailAddress === 'string' ? profile.emailAddress.toLowerCase() : '';
    if (email !== '' && email !== this.acc.email_address.trim().toLowerCase()) {
      throw new Error('gmail: the connected account is not this mailbox address');
    }
    // Watch (package 49): when the admin configured a Pub/Sub topic, register/renew
    // the Gmail watch so history sync is push-notified; expiry is ~7 days and every
    // check renews it. Without a topic, history/list polling below still syncs.
    const topic = typeof this.acc.config.pubsub_topic === 'string' ? this.acc.config.pubsub_topic.trim() : '';
    const historyId = topic ? await this.watch(topic)
      : (typeof profile.historyId === 'string' ? profile.historyId : '');
    return historyId ? { historyId } : {};
  }

  /** POST /users/me/watch — returns the historyId the next history sync starts from. */
  async watch(topicName: string): Promise<string> {
    if (!/^projects\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/topics\/[A-Za-z0-9][A-Za-z0-9._~%+-]{0,254}$/.test(topicName)) {
      throw new Error('gmail Pub/Sub topic must be projects/<project>/topics/<topic> (Settings -> Mail)');
    }
    const r = await this.api('/users/me/watch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topicName, labelIds: ['INBOX'], labelFilterBehavior: 'include' }),
    });
    if (typeof r.historyId !== 'string' || !/^\d+$/.test(r.historyId)) {
      throw new Error('gmail watch answer carries no historyId; push sync was not armed');
    }
    return r.historyId;
  }

  /** One full message plus its real attachment bytes (bounded count/size). */
  private async fullMessage(id: string): Promise<ProviderMessage> {
    const full = await this.api(`/users/me/messages/${encodeURIComponent(id)}?format=full`);
    const msg = parseGmailMessage(full) as ProviderMessage;
    const payload = (full.payload ?? {}) as Parameters<typeof gmailAttachmentRefs>[0];
    const refs = gmailAttachmentRefs(payload);
    checkedAttachmentCount(refs.length);
    if (msg.has_attachments && refs.length === 0) {
      throw new Error('gmail message is marked with attachments but none are downloadable; sync stopped, nothing was dropped silently');
    }
    const attachments: ProviderAttachment[] = [];
    for (const ref of refs) {
      if (ref.size > MAIL_ATTACHMENT_MAX_BYTES) {
        throw new Error(`gmail attachment ${ref.filename} is over 10 MB; sync stopped, nothing was dropped silently`);
      }
      let data = ref.data_b64;
      if (!data) {
        if (!ref.attachment_id) {
          throw new Error(`gmail attachment ${ref.filename} has no attachment id or inline bytes; sync stopped, nothing was dropped silently`);
        }
        const got = await this.api(
          `/users/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(ref.attachment_id)}`);
        if (typeof got.data !== 'string' || !got.data) {
          throw new Error(`gmail attachment ${ref.filename} arrived without bytes; sync stopped, nothing was dropped silently`);
        }
        data = got.data;
      }
      attachments.push(checkedAttachment(ref.filename, ref.content_type,
        Buffer.from(data, 'base64url')));
    }
    msg.attachments = attachments;
    msg.has_attachments = attachments.length > 0;
    return msg;
  }

  /**
   * History sync: EVERY message added since startHistoryId, page-token
   * paginated to the end. The page size is not a sync ceiling: limit is a
   * page hint only and nothing above it is dropped — the cursor advances
   * to the newest historyId only after all pages are read.
   */
  async historyFetch(startHistoryId: string, _limit: number): Promise<ProviderFetch> {
    const messages: ProviderMessage[] = [];
    const seen = new Set<string>();
    let pageToken: string | null = null;
    let lastHistoryId = startHistoryId;
    do {
      const page = await this.api(gmailHistoryPath(startHistoryId, pageToken));
      if (typeof page.historyId === 'string' && page.historyId) lastHistoryId = page.historyId;
      for (const id of parseGmailHistoryIds(page)) {
        if (seen.has(id)) continue;
        seen.add(id);
        messages.push(await this.fullMessage(id));
      }
      pageToken = typeof page.nextPageToken === 'string' && page.nextPageToken !== '' ? page.nextPageToken : null;
    } while (pageToken);
    return { messages, cursor: `gmail-history:${lastHistoryId}`, more: false };
  }

  async fetch(cursor: string | null, limit: number): Promise<ProviderFetch> {
    // A history cursor (from watch/history sync) reads only what changed since it.
    if (cursor !== null && /^gmail-history:\d+$/.test(cursor)) {
      return this.historyFetch(cursor.slice('gmail-history:'.length), limit);
    }
    const n = Math.min(Math.max(limit, 1), 100);
    const label = typeof this.acc.config.label_id === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(this.acc.config.label_id)
      ? this.acc.config.label_id : 'INBOX';
    const q = new URLSearchParams({ maxResults: String(n), labelIds: label });
    if (cursor) q.set('pageToken', cursor);
    const list = await this.api(`/users/me/messages?${q.toString()}`);
    const refs = Array.isArray(list.messages) ? (list.messages as { id?: unknown }[]) : [];
    const messages: ProviderMessage[] = [];
    for (const ref of refs) {
      if (typeof ref.id !== 'string' || ref.id === '') continue;
      messages.push(await this.fullMessage(ref.id));
    }
    const next = typeof list.nextPageToken === 'string' && list.nextPageToken !== '' ? list.nextPageToken : null;
    if (next) return { messages, cursor: next };
    // List exhausted: hand the next sync a history cursor so it reads only
    // what changed (watch/Pub/Sub then advances it), never a full re-list.
    const profile = await this.api('/users/me/profile').catch(() => ({} as Record<string, unknown>));
    const historyId = typeof profile.historyId === 'string' ? profile.historyId : '';
    return historyId
      ? { messages, cursor: `gmail-history:${historyId}`, more: false }
      : { messages, cursor: null };
  }

  async send(to: string, subject: string, bodyText: string, idempotencyKey?: string): Promise<string> {
    const raw = gmailRawMessage({
      from: this.acc.email_address, to, subject, bodyText,
      idempotencyKey: idempotencyKey ?? `gmail:${Date.now()}`,
    });
    const r = await this.api('/users/me/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    });
    return scrubMailSecrets(`sent by gmail${typeof r.id === 'string' ? ` (${r.id})` : ''}`, [this.refreshToken, this.clientSecret]);
  }
}

export function mailProviderFor(
  acc: MailboxAccountShape,
  secret: string,
  smtpSecret: string | null = null,
  allowlist: readonly string[] = [],
  clientSecret: string | null = null,
): MailProvider {
  switch (acc.provider) {
    case 'graph':
      return new GraphProvider(acc, secret);
    case 'ews':
      return new EwsProvider(acc, secret, allowlist);
    case 'imap':
      return new ImapProvider(acc, secret, smtpSecret, allowlist);
    case 'gmail':
      return new GmailProvider(acc, secret, clientSecret);
    default:
      throw new Error(`unknown provider ${acc.provider}`);
  }
}
