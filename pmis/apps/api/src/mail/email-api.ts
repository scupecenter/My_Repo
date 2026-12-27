/**
 * Email API providers (point 24): Resend, SendGrid and Mailgun beside SMTP.
 * The admin picks the provider in Settings, enters the API key once (sealed
 * write-only in the transport store) and the sender address; the test mail and
 * every queued mail then go through the provider's own HTTPS API. No server
 * environment and no code change at activation. Errors never quote the API
 * key or the provider body beyond a short status word.
 */
import { allowlistPinnedFetch, MAIL_TRANSPORT_ALLOWLIST } from '../integrations/allowlist-pinned';

export type EmailApiProvider = 'resend' | 'sendgrid' | 'mailgun';

export interface EmailApiConfig {
  provider: EmailApiProvider;
  apiKey: string;
  fromAddress: string;
  fromName?: string;
  /** Mailgun sending domain (required for mailgun only). */
  domain?: string;
  /** Mailgun region host: api.mailgun.net (default) or api.eu.mailgun.net. */
  apiHost?: string;
  timeoutMs: number;
}

export interface EmailApiMessage {
  to: string;
  subject: string;
  text: string;
  kind?: string;
}

export class EmailApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'EmailApiError';
  }
}

const NO_BREAK = /[\r\n]/;

function fromHeader(cfg: EmailApiConfig): string {
  const name = (cfg.fromName ?? '').replace(/["\\<>]/g, '').trim();
  return name ? `${name} <${cfg.fromAddress}>` : cfg.fromAddress;
}

/** The exact HTTPS request for one message, per provider protocol. Pure: unit-tested without network. */
export function buildEmailApiRequest(
  cfg: EmailApiConfig,
  m: EmailApiMessage,
): { url: string; method: 'POST'; headers: Record<string, string>; body: string } {
  for (const v of [m.to, m.subject, cfg.fromAddress]) {
    if (NO_BREAK.test(v)) throw new EmailApiError('header value with a line break', null, true);
  }
  if (!/^[^@\s<>]+@[^@\s<>]+$/.test(m.to)) throw new EmailApiError('not a valid recipient', null, true);
  if (cfg.provider === 'resend') {
    return {
      url: 'https://api.resend.com/emails',
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: fromHeader(cfg), to: [m.to], subject: m.subject, text: m.text }),
    };
  }
  if (cfg.provider === 'sendgrid') {
    return {
      url: 'https://api.sendgrid.com/v3/mail/send',
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: m.to }] }],
        from: { email: cfg.fromAddress, ...(cfg.fromName ? { name: cfg.fromName } : {}) },
        subject: m.subject,
        content: [{ type: 'text/plain', value: m.text }],
      }),
    };
  }
  const domain = (cfg.domain ?? '').trim();
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(domain)) throw new EmailApiError('the Mailgun domain is not configured', null, true);
  const host = cfg.apiHost === 'api.eu.mailgun.net' ? 'api.eu.mailgun.net' : 'api.mailgun.net';
  const form = new URLSearchParams({ from: fromHeader(cfg), to: m.to, subject: m.subject, text: m.text });
  return {
    url: `https://${host}/v3/${domain}/messages`,
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`, 'utf8').toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  };
}

export type EmailApiFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number; text: () => Promise<string> }>;

/** Sends one message through the provider API. 4xx (except 429) is permanent; 429/5xx/network retry. */
export async function emailApiSend(
  cfg: EmailApiConfig,
  m: EmailApiMessage,
  fetchFn?: EmailApiFetch,
): Promise<{ messageId: string }> {
  const req = buildEmailApiRequest(cfg, m);
  let res: { status: number; text: () => Promise<string> };
  try {
    // Default transport is allowlist + DNS-pinned (package 7 repair); an
    // injected fetchFn is the unit-test seam only.
    res = fetchFn
      ? await fetchFn(req.url, { ...req, signal: AbortSignal.timeout(cfg.timeoutMs) })
      : await allowlistPinnedFetch(req.url,
          { method: req.method, headers: req.headers, body: req.body, timeoutMs: cfg.timeoutMs },
          MAIL_TRANSPORT_ALLOWLIST)
          .then((r) => ({ status: r.status, text: async () => r.text }));
  } catch (e) {
    throw new EmailApiError(`the ${cfg.provider} API could not be reached: ${e instanceof Error ? e.message.slice(0, 160) : 'network error'}`, null, false);
  }
  const body = await res.text().catch(() => '');
  if (res.status >= 200 && res.status < 300) {
    let id = '';
    try {
      const j = JSON.parse(body) as Record<string, unknown>;
      id = typeof j.id === 'string' ? j.id : typeof j.message === 'string' ? j.message : '';
    } catch {
      // Non-JSON success body: fall through to the provider-status message id.
    }
    return { messageId: id || `${cfg.provider}-${res.status}` };
  }
  const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
  throw new EmailApiError(`the ${cfg.provider} API answered ${res.status}`, res.status, permanent);
}
