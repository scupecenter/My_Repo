/**
 * M5 (migration 2200): the provider-agnostic mailbox interface and its adapters. A mailbox row carries `provider`
 * (graph | ews | imap) and the non-secret `config`; the token or password stays in the definer-only secret store and
 * reaches the adapter as plaintext only inside the API process, never through the database.
 *
 *   - graph: Microsoft Graph per-user OAuth (delegated Mail.Read Mail.Send). `config` holds tenant_id and client_id;
 *     the secret is the OAuth refresh token of the owner. Sync uses the delta endpoint so a cursor comes back.
 *   - ews: on-prem Exchange Web Services over HTTPS with basic auth. `config` holds ews_url and username; the secret
 *     is the password. Sync lists the newest inbox items (no subscription: the sync is on demand).
 *   - imap: on-prem IMAP over TLS (node:tls). `config` holds host, port, tls and username; the secret is the password.
 *
 * Every adapter implements the same three calls: check, fetch (returns provider messages and an optional cursor) and
 * send. The service sanitizes and stores through the database doors; the adapters never touch the database.
 */

import { request as httpsRequest } from 'node:https';
import { randomUUID } from 'node:crypto';
import { isIP, type LookupFunction } from 'node:net';
import { hostAllowlisted, isBlockedAddress, requestPinnedUrlBody } from '../integrations/pinned-https';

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
}

interface ProviderFetch {
  messages: ProviderMessage[];
  cursor: string | null;
}

export interface MailProvider {
  /** A cheap reachability + credential check (connect). Throws with a one-line reason. */
  check(): Promise<void>;
  fetch(cursor: string | null, limit: number): Promise<ProviderFetch>;
  send(to: string, subject: string, bodyText: string): Promise<string>;
}

const UA = 'pmis-mailbox/1.0';

const MAX_RESPONSE_BYTES = 10_000_000;
const MAIL_TIMEOUT_MS = 15_000;

/** Item 253: exact hosts a System Admin allowlisted in Settings (security.mail_host_allowlist, default empty/OFF), never the environment. */
export function mailHostAllowlisted(host: string, allowlist: readonly string[] = []): boolean {
  return hostAllowlisted(host, allowlist);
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

/**
 * Every mailbox HTTP call goes through pinned-https (packages 17/49):
 * resolve once, validate every address, connect only to those addresses,
 * redirects never followed, body capped. No bare fetch.
 */
async function httpJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { 'User-Agent': UA };
  for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k] = v;
  const res = await requestPinnedUrlBody(url, {
    method: init.method ?? 'GET', headers,
    body: typeof init.body === 'string' ? init.body : undefined,
    timeoutMs: MAIL_TIMEOUT_MS, maxResponseBytes: MAX_RESPONSE_BYTES,
  });
  const text = res.body.toString('utf8');
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/**
 * Central catalogue (package 1) entries owned by this carrier: Settings
 * tab 2 messaging_notifications, Arabic/English, OFF by default, sealed
 * secret only, pinned provider hosts. One catalogue, no parallel list.
 */
export const MAIL_CATALOG = [
  { catalogId: 'smtp-email', key: 'smtp', provider: 'smtp-email', packageNo: 17,
    tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Email sending (SMTP / API)', labelAr: 'إرسال البريد', defaultEnabled: false,
    secretFields: ['password'], hosts: [] as string[],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'Message-ID', target: 'provider_msg_id', required: true },
      { source: 'account_id', target: 'account_id', fk_entity: 'mail_accounts' }] },
  { catalogId: 'mail-graph-ews-imap', key: 'mail_graph_ews_imap', provider: 'mail_graph',
    packageNo: 17, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Microsoft Graph / EWS / IMAP mail', labelAr: 'بريد مايكروسوفت وIMAP',
    defaultEnabled: false, secretFields: ['refresh_token', 'password'],
    hosts: ['graph.microsoft.com', 'login.microsoftonline.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'id', target: 'provider_msg_id', required: true },
      { source: 'account_id', target: 'account_id', fk_entity: 'mail_accounts' }] },
  { catalogId: 'gmail', key: 'gmail', provider: 'gmail', packageNo: 49,
    tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Gmail API', labelAr: 'جيميل', defaultEnabled: false,
    secretFields: ['refresh_token'],
    hosts: ['gmail.googleapis.com', 'oauth2.googleapis.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'id', target: 'provider_msg_id', required: true },
      { source: 'historyId', target: 'sync_cursor', fk_entity: 'mail_accounts' }] },
] as const;
export const mailCatalogEntry = (key: string) =>
  MAIL_CATALOG.find((e) => e.key === key) ?? null;

/** Admin custom field mapping for inbound mail: local field -> target. */
export type MailFieldMapping = Partial<Record<
  'provider_msg_id' | 'subject' | 'from_address' | 'received_at' | 'is_read' | 'has_attachments', string>>;
export type MailConflictPolicy = 'provider_wins' | 'local_wins' | 'manual';

export function validateMailFieldMapping(raw: unknown): {
  ok: boolean; mapping: MailFieldMapping; errors: string[];
} {
  const errors: string[] = []; const mapping: MailFieldMapping = {};
  if (raw === undefined || raw === null) return { ok: true, mapping, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, mapping, errors: ['field_mapping_not_object'] };
  }
  const local = ['provider_msg_id', 'subject', 'from_address', 'received_at', 'is_read', 'has_attachments'];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!local.includes(k)) { errors.push(`unknown_field:${k}`); continue; }
    if (typeof v !== 'string' || !/^[a-z][a-z0-9_]{0,60}$/.test(v)
        || /secret|token|password|api_key/.test(v)) { errors.push(`bad_target:${k}`); continue; }
    mapping[k as keyof MailFieldMapping] = v;
  }
  return { ok: errors.length === 0, mapping, errors };
}

export function applyMailFieldMapping(
  message: ProviderMessage, mapping?: MailFieldMapping,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    provider_msg_id: message.id, subject: message.subject ?? '',
    from_address: message.from ?? '', received_at: message.received_at ?? null,
    is_read: message.is_read ?? false, has_attachments: message.has_attachments ?? false,
  };
  const out: Record<string, unknown> = { ...base };
  for (const [local, target] of Object.entries(mapping ?? {})) {
    if (target && local in base) out[target] = base[local];
  }
  return out;
}

/**
 * Conflict decision for one synced message: manual never overwrites a
 * locally read/edited row with an older provider copy; the conflict is
 * logged for an admin instead of a silent overwrite.
 */
export function mailConflictDecision(input: {
  policy: MailConflictPolicy; localReceivedAt: string | null;
  providerReceivedAt: string | null; localRead: boolean; providerRead: boolean;
}): { action: 'apply' | 'keep' | 'conflict'; reason: string } {
  if (input.policy === 'provider_wins') return { action: 'apply', reason: 'provider_wins' };
  const older = input.localReceivedAt && input.providerReceivedAt
    && input.providerReceivedAt < input.localReceivedAt;
  if (older || (input.localRead && !input.providerRead)) {
    return input.policy === 'manual'
      ? { action: 'conflict', reason: 'local_newer_or_read' }
      : { action: 'keep', reason: 'local_wins' };
  }
  return { action: 'apply', reason: input.policy };
}

/**
 * Gmail native sync (package 49): users.watch registers the Pub/Sub push
 * and users.history.list pages every change since the stored historyId
 * without a page cap (nextPageToken followed by the caller). Pure
 * request builders; the caller sends them through pinned-https to
 * gmail.googleapis.com with the sealed OAuth token.
 */
export function gmailWatchCall(topicName: string): { url: string; method: string; body: string } {
  if (!/^projects\/[^/]+\/topics\/[^/]+$/.test(topicName)) {
    throw new Error('gmail watch: topic must be projects/<project>/topics/<topic>');
  }
  return {
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/watch', method: 'POST',
    body: JSON.stringify({ topicName, labelIds: ['INBOX'], labelFilterBehavior: 'INCLUDE' }),
  };
}
export function gmailHistoryCall(startHistoryId: string, pageToken?: string): { url: string; method: string } {
  if (!/^[0-9]+$/.test(startHistoryId)) throw new Error('gmail history: startHistoryId must be numeric');
  const q = new URLSearchParams({
    startHistoryId, historyTypes: 'messageAdded', maxResults: '500',
    ...(pageToken ? { pageToken } : {}),
  });
  return { url: `https://gmail.googleapis.com/gmail/v1/users/me/history?${q.toString()}`, method: 'GET' };
}
export function gmailNextPageToken(page: Record<string, unknown>): string | null {
  return typeof page.nextPageToken === 'string' && page.nextPageToken ? page.nextPageToken : null;
}

/**
 * IMAP attachments from BODYSTRUCTURE (package 17): a part whose
 * disposition is ATTACHMENT, or any non-text part of a multipart body,
 * means the message carries attachments. Never a constant false.
 */
export function imapHasAttachments(bodyStructure: string): boolean {
  const s = bodyStructure.toUpperCase();
  if (s.includes('"ATTACHMENT"')) return true;
  if (!s.includes('"MIXED"') && !s.includes('"RELATED"')) return false;
  return /"(APPLICATION|IMAGE|AUDIO|VIDEO)"/.test(s);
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

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const tenant = this.cfg('tenant_id');
    const body = new URLSearchParams({
      client_id: this.cfg('client_id'),
      grant_type: 'refresh_token',
      refresh_token: this.secret,
      scope: 'https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send offline_access',
    });
    const r = await httpJson(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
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
    return httpJson(`https://graph.microsoft.com/v1.0${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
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
    const strip = (v: unknown): string | null => typeof v === 'string' && v.startsWith('https://graph.microsoft.com/v1.0/me/') ? v.replace('https://graph.microsoft.com/v1.0', '') : null;
    const next = strip(r['@odata.deltaLink']);
    const nextLink = strip(r['@odata.nextLink']);
    return { messages, cursor: next ?? nextLink };
  }

  async send(to: string, subject: string, bodyText: string): Promise<string> {
    await this.api('/me/sendMail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: { subject, body: { contentType: 'text', content: bodyText }, toRecipients: [{ emailAddress: { address: to } }] },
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

  async fetch(_cursor: string | null, limit: number): Promise<ProviderFetch> {
    const n = Math.min(Math.max(limit, 1), 50);
    const xml = await this.soap(
      'FindItem',
      `<m:FindItem Traversal="Shallow"><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>` +
        `<t:FieldURI FieldURI="item:Subject"/><t:FieldURI FieldURI="item:DateTimeReceived"/><t:FieldURI FieldURI="message:From"/>` +
        `<t:FieldURI FieldURI="message:ToRecipients"/><t:FieldURI FieldURI="message:CcRecipients"/><t:FieldURI FieldURI="item:IsRead"/>` +
        `<t:FieldURI FieldURI="item:HasAttachments"/><t:FieldURI FieldURI="item:Preview"/><t:FieldURI FieldURI="item:TextBody"/></t:AdditionalProperties></m:ItemShape>` +
        `<m:IndexedPageItemView MaxEntriesReturned="${n}" Offset="0" BasePoint="Beginning"/><m:ParentFolderIds><t:DistinguishedFolderId Id="inbox"/></m:ParentFolderIds></m:FindItem>`,
    );
    const messages: ProviderMessage[] = [];
    const re = /<t:Message>([\s\S]*?)<\/t:Message>/g;
    let m: RegExpExecArray | null;
    const tag = (src: string, t: string): string => new RegExp(`<t:${t}[^>]*>([^<]*)</t:${t}>`).exec(src)?.[1] ?? '';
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
    return { messages, cursor: null };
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

  async fetch(_cursor: string | null, limit: number): Promise<ProviderFetch> {
    return this.session(async (talk) => {
      const sel = await talk('SELECT INBOX');
      const selWords = sel.split(/\s+/);
      const existsAt = selWords.findIndex((w) => w.toUpperCase() === 'EXISTS');
      const total = existsAt > 0 && /^\d+$/.test(selWords[existsAt - 1]!) ? Number(selWords[existsAt - 1]) : 0;
      const messages: ProviderMessage[] = [];
      if (total === 0) return { messages, cursor: null };
      const n = Math.min(Math.max(limit, 1), 50);
      const from = Math.max(1, total - n + 1);
      const raw = await talk(`FETCH ${from}:${total} (FLAGS ENVELOPE BODYSTRUCTURE BODY[TEXT]<0.20000>)`);
      const parts = raw.split(/\n\* \d+ FETCH /).filter((x) => x.trim() !== '');
      for (const p of parts) {
        const env = /ENVELOPE \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const fields: string[] = [];
        const re = /"((?:[^"\\]|\\.)*)"|NIL/g;
        let mm: RegExpExecArray | null;
        while ((mm = re.exec(env)) !== null) fields.push(mm[1] ?? '');
        const body = /BODY\[TEXT\]<0>\s*\{?\d*\}?\r?\n([\s\S]*)/i.exec(p)?.[1] ?? '';
        const flags = /FLAGS \(([^)]*)\)/i.exec(p)?.[1] ?? '';
        const seq = /^\s*\d+/.exec(p)?.[0] ?? `${total}`;
        messages.push({
          id: `imap:${seq}`,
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
          has_attachments: imapHasAttachments(p),
        });
      }
      return { messages, cursor: null };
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

export function mailProviderFor(acc: MailboxAccountShape, secret: string, smtpSecret: string | null = null, allowlist: readonly string[] = []): MailProvider {
  switch (acc.provider) {
    case 'graph':
      return new GraphProvider(acc, secret);
    case 'ews':
      return new EwsProvider(acc, secret, allowlist);
    case 'imap':
      return new ImapProvider(acc, secret, smtpSecret, allowlist);
    default:
      throw new Error(`unknown provider ${acc.provider}`);
  }
}
