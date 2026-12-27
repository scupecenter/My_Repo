import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };

/**
 * Mail API providers (item 24): Resend, SendGrid and Mailgun beside SMTP, in
 * the one sealed transport store. The key is only ever sent to the provider's
 * own host (Mailgun: its API host, or the admin-entered https base for a
 * regional domain), through the pinned-address door; redirects are refused.
 * Outlook / Microsoft 365 (point 17) joins the same store: tenant, client and
 * sender are entered in Settings, the client secret is the sealed secret, and
 * Graph sendMail runs app-only (client credentials) — no environment variable
 * and no restart. The secret is sent only to the official authority host and
 * the access token only to the official Graph host of the chosen cloud.
 */
type MailApiProvider = 'resend' | 'sendgrid' | 'mailgun' | 'outlook';
export type OutlookCloud = 'global' | 'us_gov' | 'china';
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
  /** Outlook only: the Microsoft 365 tenant and app (client) ids from Settings. */
  tenantId?: string;
  clientId?: string;
  cloud?: OutlookCloud;
}
const MAIL_API_DEFAULT_BASE: Record<MailApiProvider, string> = {
  resend: 'https://api.resend.com',
  sendgrid: 'https://api.sendgrid.com',
  mailgun: 'https://api.mailgun.net',
  outlook: 'https://graph.microsoft.com',
};
const OFFICIAL_HOSTS: Record<MailApiProvider, string[]> = {
  resend: ['api.resend.com'], sendgrid: ['api.sendgrid.com'],
  mailgun: ['api.mailgun.net', 'api.eu.mailgun.net'],
  outlook: ['graph.microsoft.com', 'graph.microsoft.us', 'microsoftgraph.chinacloudapi.cn'],
};
/** The one authority + Graph pair per Microsoft cloud; nothing else is ever called. */
const OUTLOOK_CLOUDS: Record<OutlookCloud, { authority: string; graph: string; scope: string }> = {
  global: { authority: 'https://login.microsoftonline.com', graph: 'https://graph.microsoft.com', scope: 'https://graph.microsoft.com/.default' },
  us_gov: { authority: 'https://login.microsoftonline.us', graph: 'https://graph.microsoft.us', scope: 'https://graph.microsoft.us/.default' },
  china: { authority: 'https://login.chinacloudapi.cn', graph: 'https://microsoftgraph.chinacloudapi.cn', scope: 'https://microsoftgraph.chinacloudapi.cn/.default' },
};
const outlookCloud = (cfg: MailApiConfig) => OUTLOOK_CLOUDS[cfg.cloud ?? 'global'];

export function mailApiHostProblem(cfg: MailApiConfig): string | null {
  const base = cfg.apiBase || MAIL_API_DEFAULT_BASE[cfg.provider];
  let host: string;
  try { host = new URL(base).hostname; } catch { return 'The mail API base URL is not a valid URL.'; }
  if (!OFFICIAL_HOSTS[cfg.provider].includes(host)) {
    return `The ${cfg.provider} key is only sent to ${OFFICIAL_HOSTS[cfg.provider].join(' or ')}; ${host} was refused.`;
  }
  if (cfg.provider === 'mailgun' && !cfg.domain) return 'Mailgun needs its sending domain.';
  if (cfg.provider === 'outlook') {
    if (!cfg.tenantId) return 'Outlook needs its tenant id from Settings.';
    if (!cfg.clientId) return 'Outlook needs its client id from Settings.';
    if (cfg.apiBase && cfg.apiBase !== outlookCloud(cfg).graph) {
      return `The outlook secret is only sent to ${outlookCloud(cfg).authority} and the token only to ${outlookCloud(cfg).graph}; ${host} was refused.`;
    }
  }
  return null;
}

export interface MailApiAttachment { name: string; contentType: string; contentBase64: string }
export interface MailApiCall { base: string; path: string; headers: Record<string, string>; body: string | Buffer }

/** Outlook app-only token call (pure; proven in tests). The sealed client secret
 *  travels only in this form body, only to the official authority host. */
export function outlookTokenCall(cfg: MailApiConfig): MailApiCall {
  const cloud = outlookCloud(cfg);
  return {
    base: cloud.authority,
    path: `/${encodeURIComponent(cfg.tenantId ?? '')}/oauth2/v2.0/token`,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cfg.clientId ?? '',
      client_secret: cfg.apiKey,
      scope: cloud.scope,
    }).toString(),
  };
}

/** Outlook Graph sendMail call for one message (pure; proven in tests). */
export function outlookSendCall(cfg: MailApiConfig, accessToken: string,
  m: { to: string; subject: string; text: string; attachments?: MailApiAttachment[] }): MailApiCall {
  const attachments = m.attachments ?? [];
  for (const a of attachments) {
    if (/[\r\n\0"\\]/.test(a.name) || /[\r\n\0]/.test(a.contentType)) {
      throw new MailApiError('attachment name or type with a line break or quote', true);
    }
  }
  return {
    base: outlookCloud(cfg).graph,
    path: `/v1.0/users/${encodeURIComponent(cfg.fromAddress)}/sendMail`,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: m.subject,
        body: { contentType: 'text', content: m.text },
        toRecipients: [{ emailAddress: { address: m.to } }],
        ...(cfg.fromName ? { from: { emailAddress: { address: cfg.fromAddress, name: cfg.fromName } } } : {}),
        ...(attachments.length ? {
          attachments: attachments.map((a) => ({
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: a.name, contentType: a.contentType, contentBytes: a.contentBase64,
          })),
        } : {}),
      },
      saveToSentItems: true,
    }),
  };
}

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
  if (cfg.provider === 'outlook') {
    // Graph sendMail needs an app-only access token first; mailApiSend builds
    // the real call through outlookSendCall once the token is in hand.
    throw new MailApiError('outlook send needs a Graph access token', true);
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
  const boundary = `sham-${Buffer.from(`${m.to}:${m.subject}`).toString('hex').slice(0, 24)}-${attachments.length}`;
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
  if (cfg.provider === 'outlook') return outlookTokenCall(cfg);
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
  const resolved = await resolveWebhookUrl(`${c.base}${c.path}`);
  if ('error' in resolved) throw new MailApiError(`address refused: ${resolved.error}`, true);
  const r = await requestPinnedHttpsBody(resolved.target,
    { method, headers: c.headers, body: method === 'GET' ? undefined : c.body,
      timeoutMs: cfg.timeoutMs, maxResponseBytes: 1_000_000 });
  return { status: r.status, text: r.body.toString('utf8') };
}

/** Outlook access tokens, cached per tenant/client/cloud until shortly before
 *  expiry. The cache key never holds the secret; a rotated secret simply
 *  misses on its next token fetch after the cached token expires or is refused. */
const outlookTokens = new Map<string, { token: string; expiresAt: number }>();

async function outlookAccessToken(cfg: MailApiConfig): Promise<string> {
  const key = [cfg.cloud ?? 'global', cfg.tenantId ?? '', cfg.clientId ?? ''].join('|');
  const hit = outlookTokens.get(key);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const r = await call(cfg, outlookTokenCall(cfg), 'POST');
  if (r.status < 200 || r.status >= 300) {
    // Never quote the authority answer: it can echo request fields.
    throw new MailApiError(`outlook authority answered ${r.status}`,
      r.status >= 400 && r.status < 500 && r.status !== 429);
  }
  let j: { access_token?: string; expires_in?: number };
  try { j = JSON.parse(r.text) as { access_token?: string; expires_in?: number }; }
  catch { throw new MailApiError('outlook authority answered without a token', false); }
  if (!j.access_token) throw new MailApiError('outlook authority answered without a token', false);
  const ttlMs = Math.max(60, Number(j.expires_in ?? 3600)) * 1000;
  outlookTokens.set(key, { token: j.access_token, expiresAt: Date.now() + ttlMs });
  return j.access_token;
}

/** Sends one mail through the provider API. Resolves with the provider message id when it gives one. */
export async function mailApiSend(cfg: MailApiConfig,
  m: { to: string; subject: string; text: string; attachments?: MailApiAttachment[] }): Promise<{ messageId: string | null }> {
  if (cfg.provider === 'outlook') {
    const token = await outlookAccessToken(cfg);
    const r = await call(cfg, outlookSendCall(cfg, token, m), 'POST');
    if (r.status < 200 || r.status >= 300) {
      if (r.status === 401) outlookTokens.clear();
      // Graph errors are not quoted whole; the status is the actionable part.
      throw new MailApiError(`outlook answered ${r.status}`,
        r.status >= 400 && r.status < 500 && r.status !== 429);
    }
    return { messageId: null };
  }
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
    if (cfg.provider === 'outlook') {
      await outlookAccessToken(cfg);
      return { ok: true, detail: 'outlook authority issued an app-only token; the tenant, client and secret work.' };
    }
    const r = await call(cfg, mailApiProbeCall(cfg), 'GET');
    return r.status >= 200 && r.status < 300
      ? { ok: true, detail: `${cfg.provider} answered ${r.status}; the key works.` }
      : { ok: false, detail: `${cfg.provider} answered ${r.status}; check the key${cfg.provider === 'mailgun' ? ' and domain' : ''}.` };
  } catch (e) {
    return { ok: false, detail: `Could not reach ${cfg.provider}: ${(e as Error).message.slice(0, 200)}` };
  }
}
