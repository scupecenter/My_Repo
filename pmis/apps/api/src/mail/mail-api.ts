import { requestPinnedHttpsBody, resolveWebhookUrl, type PinnedTransportOptions } from '../common/pinned-https';
const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };

/**
 * Mail API providers (item 24): Resend, SendGrid and Mailgun beside SMTP, in
 * the one sealed transport store. The key is only ever sent to the provider's
 * own host (Mailgun: its API host, or the admin-entered https base for a
 * regional domain), through the pinned-address door; redirects are refused.
 */
type MailApiProvider = 'resend' | 'sendgrid' | 'mailgun';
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
  /** INT-04 admin row transport (kind 'mail') for an on-premise API base. */
  transport?: PinnedTransportOptions;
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

export function mailApiHostProblem(cfg: MailApiConfig): string | null {
  const base = cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider];
  let host: string;
  try { host = new URL(base).hostname; } catch { return 'The mail API base URL is not a valid URL.'; }
  const rowNamesHost = (cfg.transport?.allowPrivateHosts ?? []).some((e) => e.toLowerCase() === host.toLowerCase());
  if (!OFFICIAL_HOSTS[cfg.provider].includes(host) && !rowNamesHost) {
    return `The ${cfg.provider} key is only sent to ${OFFICIAL_HOSTS[cfg.provider].join(' or ')}; ${host} was refused.`;
  }
  if (cfg.provider === 'mailgun' && !cfg.domain) return 'Mailgun needs its sending domain.';
  return null;
}

export interface MailApiAttachment { name: string; contentType: string; contentBase64: string }
export interface MailApiCall { base: string; path: string; headers: Record<string, string>; body: string | Buffer }

/** The provider's send call for one message (pure; proven in tests). */
export function mailApiSendCall(cfg: MailApiConfig,
  m: { to: string; subject: string; text: string; attachments?: MailApiAttachment[] }): MailApiCall {
  const base = stripTrailingSlashes((cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider]));
  const from = cfg.fromName ? `${cfg.fromName} <${cfg.fromAddress}>` : cfg.fromAddress;
  const attachments = m.attachments ?? [];
  for (const a of attachments) {
    if (/[\r\n\0"\\]/.test(a.name) || /[\r\n\0]/.test(a.contentType)) {
      throw new MailApiError('attachment name or type with a line break or quote', true);
    }
  }
  if (cfg.provider === 'resend') {
    return { base, path: '/emails',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text,
        ...(attachments.length ? { attachments: attachments.map((a) => ({ filename: a.name, content: a.contentBase64 })) } : {}) }) };
  }
  if (cfg.provider === 'sendgrid') {
    return { base, path: '/v3/mail/send',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ personalizations: [{ to: [{ email: m.to }] }],
        from: { email: cfg.fromAddress, ...(cfg.fromName ? { name: cfg.fromName } : {}) },
        subject: m.subject, content: [{ type: 'text/plain', value: m.text }],
        ...(attachments.length ? { attachments: attachments.map((a) => ({ content: a.contentBase64, filename: a.name, type: a.contentType, disposition: 'attachment' })) } : {}) }) };
  }
  if (attachments.length === 0) {
    const form = new URLSearchParams({ from, to: m.to, subject: m.subject, text: m.text });
    return { base, path: `/v3/${encodeURIComponent(cfg.domain)}/messages`,
      headers: { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString() };
  }
  // Mailgun takes file parts: one multipart/form-data body, attachment bytes raw.
  const boundary = `workspace-${Buffer.from(`${m.to}:${m.subject}`).toString('hex').slice(0, 24)}-${attachments.length}`;
  const chunks: Buffer[] = [];
  for (const [k, v] of [['from', from], ['to', m.to], ['subject', m.subject], ['text', m.text]] as const) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`, 'utf8'));
  }
  for (const a of attachments) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachment"; filename="${a.name}"\r\nContent-Type: ${a.contentType}\r\n\r\n`, 'utf8'));
    chunks.push(Buffer.from(a.contentBase64, 'base64'));
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { base, path: `/v3/${encodeURIComponent(cfg.domain)}/messages`,
    headers: { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}`,
      'content-type': `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat(chunks) };
}

/** The provider's own key-check door for the connection test. */
export function mailApiProbeCall(cfg: MailApiConfig): MailApiCall {
  const base = stripTrailingSlashes((cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider]));
  if (cfg.provider === 'resend') {
    return { base, path: '/domains', headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  if (cfg.provider === 'sendgrid') {
    return { base, path: '/v3/scopes', headers: { authorization: `Bearer ${cfg.apiKey}` }, body: '' };
  }
  return { base, path: `/v3/domains/${encodeURIComponent(cfg.domain)}`,
    headers: { authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString('base64')}` }, body: '' };
}

export class MailApiError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message); this.name = 'MailApiError';
  }
}

async function call(cfg: MailApiConfig, c: MailApiCall, method: string): Promise<{ status: number; text: string }> {
  const problem = mailApiHostProblem(cfg);
  if (problem) throw new MailApiError(problem, true);
  const resolved = await resolveWebhookUrl(`${c.base}${c.path}`, cfg.transport);
  if ('error' in resolved) throw new MailApiError(`address refused: ${resolved.error}`, true);
  const r = await requestPinnedHttpsBody(resolved.target,
    { method, headers: c.headers, body: method === 'GET' ? undefined : c.body,
      timeoutMs: cfg.timeoutMs, maxResponseBytes: 1_000_000,
      ca: cfg.transport?.ca, mtls: cfg.transport?.mtls });
  return { status: r.status, text: r.body.toString('utf8') };
}

/** Sends one mail through the provider API. Resolves with the provider message id when it gives one. */
export async function mailApiSend(cfg: MailApiConfig,
  m: { to: string; subject: string; text: string; attachments?: MailApiAttachment[] }): Promise<{ messageId: string | null }> {
  const r = await call(cfg, mailApiSendCall(cfg, m), 'POST');
  if (r.status < 200 || r.status >= 300) {
    throw new MailApiError(`${cfg.provider} answered ${r.status}: ${r.text.slice(0, 300)}`,
      r.status >= 400 && r.status < 500 && r.status !== 429);
  }
  try {
    const j = JSON.parse(r.text) as { id?: string };
    return { messageId: j.id ?? null };
  } catch { return { messageId: null }; }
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
