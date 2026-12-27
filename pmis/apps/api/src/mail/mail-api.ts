import { allowlistPinnedFetch, MAIL_TRANSPORT_ALLOWLIST } from '../integrations/allowlist-pinned';

/**
 * Mail API providers (package 7): Resend, SendGrid and Mailgun beside SMTP, in
 * the one sealed transport store. This is the ONLY provider module: the union
 * with main kept this file (main's attachments and official-host door) and
 * moved in the carrier's idempotency key, native paginated lists and
 * Retry-After classification. The key is only ever sent to the provider's own
 * official host, through the allowlist + DNS-pinned door; redirects are
 * refused and no server environment is read.
 */
export type MailApiProvider = 'resend' | 'sendgrid' | 'mailgun';
/** Central catalogue (package 1) entries, package 7: Settings tab 2
 * messaging_notifications, ar/en, OFF by default, sealed secret only. */
export const MAIL_PROVIDER_CATALOG = [
  { key: 'resend', catalogId: 'resend', packageNo: 7, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Resend', labelAr: 'ريسيند', defaultEnabled: false,
    secretFields: ['api_key', 'webhook_secret'], hosts: ['api.resend.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'type', target: 'kind', required: true }, { source: 'data.email_id', target: 'message_id', fk_entity: 'mail_outbox' }] },
  { key: 'sendgrid', catalogId: 'sendgrid', packageNo: 7, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'SendGrid', labelAr: 'سيند جريد', defaultEnabled: false,
    secretFields: ['api_key', 'webhook_secret'], hosts: ['api.sendgrid.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'event', target: 'kind', required: true }, { source: 'sg_message_id', target: 'message_id', fk_entity: 'mail_outbox' }] },
  { key: 'mailgun', catalogId: 'mailgun', packageNo: 7, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Mailgun', labelAr: 'ميل جن', defaultEnabled: false,
    secretFields: ['api_key', 'webhook_secret'], hosts: ['api.mailgun.net', 'api.eu.mailgun.net'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'event-data.event', target: 'kind', required: true }, { source: 'event-data.message.headers.message-id', target: 'message_id', fk_entity: 'mail_outbox' }] },
] as const;
export const mailProviderCatalogEntry = (key: string) =>
  MAIL_PROVIDER_CATALOG.find((e) => e.key === key) ?? null;
export interface MailApiConfig {
  provider: MailApiProvider;
  apiKey: string;
  fromAddress: string;
  fromName: string;
  /** Mailgun sending domain (required there); ignored by the others. */
  domain: string;
  /** Optional https base override (Mailgun EU / regional); official host otherwise. */
  apiBase: string;
  timeoutMs: number;
}
const MAIL_API_DEFAULT_BASE: Record<MailApiProvider, string> = {
  resend: 'https://api.resend.com',
  sendgrid: 'https://api.sendgrid.com',
  mailgun: 'https://api.mailgun.net',
};
const OFFICIAL_HOSTS: Record<MailApiProvider, string[]> = {
  resend: ['api.resend.com'], sendgrid: ['api.sendgrid.com'],
  mailgun: ['api.mailgun.net', 'api.eu.mailgun.net'],
};
const stripTrailingSlashes = (s: string): string => {
  let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e);
};

export function mailApiHostProblem(cfg: MailApiConfig): string | null {
  const base = cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider];
  let u: URL;
  try { u = new URL(base); } catch { return 'The mail API base URL is not a valid URL.'; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
    return 'The mail API base must be a plain https origin.';
  }
  if (!OFFICIAL_HOSTS[cfg.provider].includes(u.hostname.toLowerCase())) {
    return `The ${cfg.provider} key is only sent to ${OFFICIAL_HOSTS[cfg.provider].join(' or ')}; ${u.hostname} was refused.`;
  }
  if (cfg.provider === 'mailgun' && !cfg.domain) return 'Mailgun needs its sending domain.';
  return null;
}

export interface MailApiAttachment { name: string; contentType: string; contentBase64: string }
export interface MailApiMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  kind?: string;
  attachments?: MailApiAttachment[];
  /** The mail_outbox id: provider-side dedupe so a retry after an ambiguous
   * timeout cannot deliver twice (Resend Idempotency-Key, SendGrid
   * custom_args, Mailgun v:idempotency_key variable). */
  idempotencyKey?: string;
  tags?: string[];
}
export interface MailApiCall { base: string; path: string; headers: Record<string, string>; body: string | Buffer }

const NO_BREAK = /[\r\n\0]/;
function fromHeader(cfg: MailApiConfig): string {
  const name = (cfg.fromName ?? '').replace(/["\\<>]/g, '').trim();
  return name ? `${name} <${cfg.fromAddress}>` : cfg.fromAddress;
}

/** The provider's send call for one message (pure; proven in tests). */
export function mailApiSendCall(cfg: MailApiConfig, m: MailApiMessage): MailApiCall {
  for (const v of [m.to, m.subject, cfg.fromAddress]) {
    if (NO_BREAK.test(v)) throw new MailApiError('header value with a line break', true);
  }
  if (!/^[^@\s<>]+@[^@\s<>]+$/.test(m.to)) throw new MailApiError('not a valid recipient', true);
  const base = stripTrailingSlashes(cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider]);
  const from = fromHeader(cfg);
  const attachments = m.attachments ?? [];
  for (const a of attachments) {
    if (/[\r\n\0"\\]/.test(a.name) || NO_BREAK.test(a.contentType)) {
      throw new MailApiError('attachment name or type with a line break or quote', true);
    }
  }
  const tags = (m.tags ?? []).filter((t) => /^[A-Za-z0-9_.-]{1,64}$/.test(t)).slice(0, 10);
  if (cfg.provider === 'resend') {
    return { base, path: '/emails',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json',
        ...(m.idempotencyKey ? { 'idempotency-key': m.idempotencyKey } : {}) },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text,
        ...(m.html ? { html: m.html } : {}),
        ...(tags.length ? { tags: tags.map((t) => ({ name: 'kind', value: t })) } : {}),
        ...(attachments.length ? { attachments: attachments.map((a) => ({ filename: a.name, content: a.contentBase64 })) } : {}) }) };
  }
  if (cfg.provider === 'sendgrid') {
    return { base, path: '/v3/mail/send',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: m.to }],
          ...(m.idempotencyKey ? { custom_args: { idempotency_key: m.idempotencyKey } } : {}) }],
        from: { email: cfg.fromAddress, ...(cfg.fromName ? { name: cfg.fromName } : {}) },
        subject: m.subject,
        content: [{ type: 'text/plain', value: m.text },
          ...(m.html ? [{ type: 'text/html', value: m.html }] : [])],
        ...(tags.length ? { categories: tags } : {}),
        ...(attachments.length ? { attachments: attachments.map((a) => ({ content: a.contentBase64, filename: a.name, type: a.contentType, disposition: 'attachment' })) } : {}),
      }) };
  }
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(cfg.domain)) {
    throw new MailApiError('the Mailgun domain is not configured', true);
  }
  const fields: [string, string][] = [['from', from], ['to', m.to], ['subject', m.subject], ['text', m.text]];
  if (m.html) fields.push(['html', m.html]);
  if (m.idempotencyKey) fields.push(['v:idempotency_key', m.idempotencyKey]);
  for (const t of tags) fields.push(['o:tag', t]);
  const path = `/v3/${encodeURIComponent(cfg.domain)}/messages`;
  const auth = { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}` };
  if (attachments.length === 0) {
    return { base, path,
      headers: { ...auth, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString() };
  }
  // Mailgun takes file parts: one multipart/form-data body, attachment bytes raw.
  const boundary = `mail-${Buffer.from(`${m.to}:${m.subject}:${m.idempotencyKey ?? ''}`).toString('hex').slice(0, 32)}-${attachments.length}`;
  const chunks: Buffer[] = [];
  for (const [k, v] of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`, 'utf8'));
  }
  for (const a of attachments) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachment"; filename="${a.name}"\r\nContent-Type: ${a.contentType}\r\n\r\n`, 'utf8'));
    chunks.push(Buffer.from(a.contentBase64, 'base64'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { base, path,
    headers: { ...auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(chunks) };
}

/** The provider's own key-check door for the connection test. */
export function mailApiProbeCall(cfg: MailApiConfig): MailApiCall {
  const base = stripTrailingSlashes(cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider]);
  if (cfg.provider === 'resend') {
    return { base, path: '/domains', headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  if (cfg.provider === 'sendgrid') {
    return { base, path: '/v3/scopes', headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  return { base, path: `/v3/domains/${encodeURIComponent(cfg.domain)}`,
    headers: { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}` }, body: '' };
}

/**
 * Native provider list, paginated: Resend domains (cursor: limit+after),
 * SendGrid bounces (limit+offset), Mailgun domains (limit+skip). Pure
 * request builder; the caller runs it through the same allowlist+pinned
 * door, so the sealed key only reaches the official host.
 */
export function mailApiListCall(
  cfg: MailApiConfig, page: { limit?: number; cursor?: string } = {},
): MailApiCall {
  const base = stripTrailingSlashes(cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider]);
  const limit = Math.min(Math.max(page.limit ?? 50, 1), 100);
  const cursor = (page.cursor ?? '').trim();
  if (cfg.provider === 'resend') {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set('after', cursor);
    return { base, path: `/domains?${q}`, headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  if (cfg.provider === 'sendgrid') {
    const offset = /^\d+$/.test(cursor) ? cursor : '0';
    return { base, path: `/v3/suppression/bounces?limit=${limit}&offset=${offset}`,
      headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  const skip = /^\d+$/.test(cursor) ? cursor : '0';
  return { base, path: `/v3/domains?limit=${limit}&skip=${skip}`,
    headers: { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}` }, body: '' };
}

export class MailApiError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
    readonly status: number | null = null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = 'MailApiError';
  }
}

function retryAfterMs(headers: Record<string, string>): number | null {
  const v = headers['retry-after']?.trim();
  if (!v) return null;
  const secs = Number(v);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 86_400_000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, Math.min(at - Date.now(), 86_400_000)) : null;
}

async function call(cfg: MailApiConfig, c: MailApiCall, method: string):
  Promise<{ status: number; text: string; headers: Record<string, string> }> {
  const problem = mailApiHostProblem(cfg);
  if (problem) throw new MailApiError(problem, true);
  const r = await allowlistPinnedFetch(`${c.base}${c.path}`,
    { method, headers: c.headers, body: method === 'GET' ? undefined : c.body, timeoutMs: cfg.timeoutMs },
    MAIL_TRANSPORT_ALLOWLIST);
  return { status: r.status, text: r.text, headers: r.headers };
}

/** Permanent vs retryable classification (408/429/5xx retry, other 4xx permanent). */
export function mailApiErrorForStatus(cfg: MailApiConfig, r: { status: number; headers: Record<string, string> }): MailApiError {
  // 4xx (except 408/429) is permanent; 408/429/5xx retry through the one
  // mail_outbox back-off/dead-letter door, honouring Retry-After.
  const permanent = r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 408;
  return new MailApiError(`${cfg.provider} answered ${r.status}`, permanent, r.status, retryAfterMs(r.headers));
}

/** Sends one mail through the provider API. Resolves with the provider message id when it gives one. */
export async function mailApiSend(cfg: MailApiConfig, m: MailApiMessage): Promise<{ messageId: string | null }> {
  let r: { status: number; text: string; headers: Record<string, string> };
  try {
    r = await call(cfg, mailApiSendCall(cfg, m), 'POST');
  } catch (e) {
    if (e instanceof MailApiError) throw e;
    throw new MailApiError(`the ${cfg.provider} API could not be reached: ${e instanceof Error ? e.message.slice(0, 160) : 'network error'}`, false);
  }
  if (r.status < 200 || r.status >= 300) throw mailApiErrorForStatus(cfg, r);
  try {
    const j = JSON.parse(r.text) as { id?: string };
    return { messageId: j.id ?? r.headers['x-message-id'] ?? null };
  } catch { return { messageId: r.headers['x-message-id'] ?? null }; }
}

/** Real key check against the provider door; never sends mail. */
export async function mailApiTest(cfg: MailApiConfig): Promise<{ ok: boolean; detail: string }> {
  const problem = mailApiHostProblem(cfg);
  if (problem) return { ok: false, detail: problem };
  try {
    const r = await call(cfg, mailApiProbeCall(cfg), 'GET');
    return r.status >= 200 && r.status < 300
      ? { ok: true, detail: `${cfg.provider} answered ${r.status}; the key works.` }
      : { ok: false, detail: `${cfg.provider} answered ${r.status}; check the key${cfg.provider === 'mailgun' ? ' and domain' : ''}.` };
  } catch (e) {
    return { ok: false, detail: `Could not reach ${cfg.provider}: ${(e as Error).message.slice(0, 200)}` };
  }
}

/** One page of the native list; next_cursor is null on the last page. */
export async function mailApiList(
  cfg: MailApiConfig, page: { limit?: number; cursor?: string } = {},
): Promise<{ provider: MailApiProvider; items: unknown[]; next_cursor: string | null }> {
  const limit = Math.min(Math.max(page.limit ?? 50, 1), 100);
  const r = await call(cfg, mailApiListCall(cfg, page), 'GET');
  if (r.status < 200 || r.status >= 300) throw mailApiErrorForStatus(cfg, r);
  let parsed: unknown = null;
  try { parsed = JSON.parse(r.text); } catch { /* items stay empty */ }
  const o = (parsed ?? {}) as Record<string, unknown>;
  const items = Array.isArray(parsed) ? parsed
    : Array.isArray(o.data) ? o.data : Array.isArray(o.items) ? o.items : [];
  let next: string | null = null;
  if (items.length >= limit) {
    if (cfg.provider === 'resend') {
      const last = items[items.length - 1] as Record<string, unknown> | undefined;
      next = typeof last?.id === 'string' ? last.id : null;
    } else {
      const cur = /^\d+$/.test(page.cursor ?? '') ? Number(page.cursor) : 0;
      next = String(cur + items.length);
    }
  }
  return { provider: cfg.provider, items, next_cursor: next };
}
