/**
 * CON-09: OAuth2 for Microsoft 365 / Google mail. Microsoft is turning off
 * password SMTP AUTH by default, so the system mail channel and the mailbox
 * IMAP/SMTP adapters authenticate with XOAUTH2, and the system form also
 * offers Microsoft Graph sendMail and the Gmail API as providers. One token
 * client is shared by every path; secrets arrive already unsealed inside the
 * server and are never logged or returned. Everything ships OFF: the admin
 * chooses auth_method/provider in Settings and activates the channel.
 */

import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';

export type MailAuthMethod = 'password' | 'oauth2' | 'none';
export type MailOAuthProvider = 'microsoft' | 'google';

export interface MailOAuthConfig {
  provider: MailOAuthProvider;
  /** Microsoft tenant id (microsoft only). */
  tenantId?: string;
  clientId: string;
  /** Sealed client secret (microsoft client-credentials / google refresh). */
  clientSecret?: string;
  /** Sealed refresh token (google, and delegated microsoft mailbox). */
  refreshToken?: string;
  /** The mailbox the token acts for (Graph sendMail / XOAUTH2 user). */
  mailbox: string;
  /** Scope override; defaults per provider+purpose below. */
  scope?: string;
}

export const MICROSOFT_SMTP_SCOPE = 'https://outlook.office365.com/.default';
export const MICROSOFT_GRAPH_SCOPE = 'https://graph.microsoft.com/.default';
export const GOOGLE_MAIL_SCOPE = 'https://mail.google.com/';

/** The XOAUTH2 SASL initial response (RFC 7628): user=<mailbox>^Aauth=Bearer <token>^A^A, base64. */
export function xoauth2Sasl(user: string, accessToken: string): string {
  return Buffer.from(`user=${user}\x01auth=Bearer ${accessToken}\x01\x01`, 'utf8').toString('base64');
}

export type SmtpAuthPlan = 'xoauth2' | 'plain' | 'login' | 'none';

/**
 * Which AUTH mechanism one SMTP session uses. oauth2 never falls back to a
 * password mechanism: a server that does not offer XOAUTH2 is refused, so a
 * token is never silently replaced by (or leaked as) a password attempt.
 */
export function smtpAuthPlan(caps: Iterable<string>, method: MailAuthMethod, hasUser: boolean): SmtpAuthPlan {
  if (method === 'none' || !hasUser) return 'none';
  const auth = [...caps].find((x) => x.toUpperCase().startsWith('AUTH'))?.toUpperCase() ?? '';
  if (method === 'oauth2') {
    if (!/\bXOAUTH2\b/.test(auth)) throw new Error('the mail server does not offer AUTH XOAUTH2 (oauth2 was chosen in Settings; no password fallback)');
    return 'xoauth2';
  }
  if (/\bPLAIN\b/.test(auth) || !/\bLOGIN\b/.test(auth)) return 'plain';
  return 'login';
}

/** The IMAP AUTHENTICATE command for oauth2 (LOGIN stays the password path). */
export function imapXoauth2Command(tag: string, user: string, accessToken: string): string {
  return `${tag} AUTHENTICATE XOAUTH2 ${xoauth2Sasl(user, accessToken)}`;
}

export interface TokenRequest { url: string; body: string }

/** The token-endpoint call for one config: client-credentials (microsoft app) or refresh-token (google / delegated). */
export function mailTokenRequest(cfg: MailOAuthConfig, purpose: 'smtp' | 'graph' | 'gmail' | 'imap'): TokenRequest {
  if (cfg.provider === 'microsoft') {
    if (!cfg.tenantId) throw new Error('microsoft mail oauth needs the tenant id from Settings');
    const url = `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
    const scope = cfg.scope ?? (purpose === 'graph' ? MICROSOFT_GRAPH_SCOPE : MICROSOFT_SMTP_SCOPE);
    if (cfg.refreshToken) {
      return { url, body: new URLSearchParams({
        client_id: cfg.clientId, grant_type: 'refresh_token', refresh_token: cfg.refreshToken,
        scope: `${scope} offline_access`, ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
      }).toString() };
    }
    if (!cfg.clientSecret) throw new Error('microsoft mail oauth needs the sealed client secret from Settings');
    return { url, body: new URLSearchParams({
      client_id: cfg.clientId, client_secret: cfg.clientSecret,
      grant_type: 'client_credentials', scope,
    }).toString() };
  }
  if (!cfg.refreshToken) throw new Error('google mail oauth needs the sealed refresh token from Settings');
  return {
    url: 'https://oauth2.googleapis.com/token',
    body: new URLSearchParams({
      client_id: cfg.clientId, grant_type: 'refresh_token', refresh_token: cfg.refreshToken,
      ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
      scope: cfg.scope ?? GOOGLE_MAIL_SCOPE,
    }).toString(),
  };
}

export type TokenFetch = (url: string, body: string) => Promise<{ status: number; json: Record<string, unknown> }>;

const defaultFetch: TokenFetch = async (url, body) => {
  // Pinned HTTPS only (SSRF/rebinding guard), never bare fetch to a token endpoint.
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error('mail oauth token endpoint refused');
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: 'POST', timeoutMs: 15_000, maxResponseBytes: 1_048_576,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  });
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(res.body.toString('utf8')) as Record<string, unknown>; }
  catch { throw new Error(`mail oauth token endpoint answered non-JSON (HTTP ${res.status})`); }
  return { status: res.status, json };
};

/**
 * Access-token cache with the one-refresh rule: a cached token is reused
 * until near expiry; a caller that gets a 401/535 asks once with
 * forceRefresh, and a second failure is the caller's to report (no loop).
 */
export class MailOAuthTokenCache {
  private cached: { token: string; expiresAt: number } | null = null;
  private refreshes = 0;

  private readonly cfg: MailOAuthConfig;
  private readonly purpose: 'smtp' | 'graph' | 'gmail' | 'imap';
  private readonly doFetch: TokenFetch;

  constructor(cfg: MailOAuthConfig, purpose: 'smtp' | 'graph' | 'gmail' | 'imap', doFetch: TokenFetch = defaultFetch) {
    this.cfg = cfg;
    this.purpose = purpose;
    this.doFetch = doFetch;
  }

  async token(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.cached && this.cached.expiresAt > Date.now() + 60_000) return this.cached.token;
    if (forceRefresh) {
      this.refreshes += 1;
      if (this.refreshes > 1) throw new Error('mail oauth token was already refreshed once and is still refused');
    }
    const req = mailTokenRequest(this.cfg, this.purpose);
    const r = await this.doFetch(req.url, req.body);
    const token = r.json.access_token;
    if (r.status < 200 || r.status >= 300 || typeof token !== 'string' || token === '') {
      const code = typeof r.json.error === 'string' ? ` (${r.json.error})` : '';
      throw new Error(`mail oauth token request answered ${r.status}${code}`);
    }
    const ttl = typeof r.json.expires_in === 'number' ? r.json.expires_in : 3600;
    this.cached = { token, expiresAt: Date.now() + ttl * 1000 };
    return token;
  }
}

/** Microsoft Graph sendMail call (app-only: /users/{mailbox}/sendMail). */
export function graphSendMailCall(mailbox: string, accessToken: string,
  m: { to: string; subject: string; text: string; attachments?: { name: string; contentType: string; contentBase64: string }[] }):
  { url: string; headers: Record<string, string>; body: string } {
  return {
    url: `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/sendMail`,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: m.subject,
        body: { contentType: 'text', content: m.text },
        toRecipients: [{ emailAddress: { address: m.to } }],
        ...((m.attachments?.length) ? {
          attachments: m.attachments.map((a) => ({
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: a.name, contentType: a.contentType, contentBytes: a.contentBase64,
          })),
        } : {}),
      },
      saveToSentItems: true,
    }),
  };
}

/** Gmail API send call: one RFC 5322 message, base64url in { raw }. */
export function gmailSendCall(accessToken: string, rawMessage: string):
  { url: string; headers: Record<string, string>; body: string } {
  return {
    url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(rawMessage, 'utf8').toString('base64url') }),
  };
}

/** A private CA pasted in Settings must be one PEM certificate block (never a key). */
export function caPemProblem(pem: string | null | undefined): string | null {
  if (!pem || pem.trim() === '') return null;
  if (/PRIVATE KEY/.test(pem)) return 'Paste the CA certificate only, never a private key.';
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length === 0) return 'The private CA must be a PEM certificate (-----BEGIN CERTIFICATE-----).';
  const rest = pem.replace(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, '').trim();
  if (rest !== '') return 'The private CA field holds PEM certificates only.';
  return null;
}

/**
 * The sealed secret slot for oauth2 holds either the plain client secret
 * (microsoft app) or a JSON envelope {client_secret, refresh_token}
 * (google / delegated). Parsing never throws: a non-JSON secret is the
 * client secret itself.
 */
export function parseMailOAuthSecret(secret: string | null): { clientSecret?: string; refreshToken?: string } {
  if (!secret) return {};
  try {
    const j = JSON.parse(secret) as Record<string, unknown>;
    if (j && typeof j === 'object' && ('client_secret' in j || 'refresh_token' in j)) {
      return {
        clientSecret: typeof j.client_secret === 'string' && j.client_secret ? j.client_secret : undefined,
        refreshToken: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : undefined,
      };
    }
  } catch { /* plain secret */ }
  return { clientSecret: secret };
}
