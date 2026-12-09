import type { OutlookMailConfig } from '../config/config';
import type { OutgoingMail } from './smtp';

/**
 * Outbound mail through Microsoft 365 (AH-52): Microsoft Graph sendMail with the client-credentials flow, the Outlook side of the mail channel.
 * SMTP stays the default (`MAIL_PROVIDER=smtp`); with `MAIL_PROVIDER=outlook` the outbox worker delivers through Graph instead, and the SMTP relay
 * is not used at all. No dependency: the API sends a few mails an hour, and the Graph calls are two plain HTTPS requests.
 *
 * - The token is fetched once and reused until shortly before it expires (client-credentials, scope https://graph.microsoft.com/.default).
 * - A 202 from sendMail means the mail is accepted; Graph returns no Message-ID, so the delivery records null (the outbox keeps its own id).
 * - Errors never quote a request body or a response body: the client secret is only ever sent in the token request, never logged or returned.
 */

export class GraphError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'GraphError';
  }
}

const LOGIN_BASE = 'https://login.microsoftonline.com';
const GRAPH_BASE = 'https://graph.microsoft.com';
/** The token is refreshed this long before it expires, so a slow send never races the expiry. */
const TOKEN_MARGIN_MS = 60_000;
const ADDR_RE = /^[^\s<>@]+@[^\s<>@]+$/;

/** The sendMail request body (Graph v1.0). `saveToSentItems` stays false: the outbox is the record of what was sent. */
export function buildSendMail(m: OutgoingMail): Record<string, unknown> {
  if (!ADDR_RE.test(m.to)) throw new GraphError('not a valid recipient', null, true);
  const message: Record<string, unknown> = {
    subject: m.subject,
    body: { contentType: 'Text', content: m.text },
    toRecipients: [{ emailAddress: { address: m.to } }],
  };
  if (m.kind) message.internetMessageHeaders = [{ name: 'X-PMIS-Kind', value: m.kind }];
  return { message, saveToSentItems: false };
}

export interface OutlookEndpoints {
  /** Test-only override of the Microsoft sign-in host (default https://login.microsoftonline.com). */
  loginBase?: string;
  /** Test-only override of the Graph host (default https://graph.microsoft.com). */
  graphBase?: string;
}

/** One Outlook sender: holds the cached access token. Create one per process (MailService does) and reuse it. */
export class OutlookMail {
  private token: string | null = null;
  private tokenExpiresAt = 0;

  constructor(
    private readonly cfg: OutlookMailConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly endpoints: OutlookEndpoints = {},
  ) {}

  /** Sends one mail. Resolves with no Message-ID (Graph returns none); rejects with GraphError (`permanent` for a 4xx refusal, which is not retried). */
  async send(m: OutgoingMail): Promise<{ messageId: null }> {
    const body = buildSendMail(m);
    const token = await this.accessToken();
    const url = `${this.endpoints.graphBase ?? GRAPH_BASE}/v1.0/users/${encodeURIComponent(this.cfg.sender)}/sendMail`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new GraphError(
        e instanceof Error && e.name === 'TimeoutError' ? 'the Microsoft Graph server did not answer in time' : 'could not reach Microsoft Graph',
        null,
        false,
      );
    }
    if (res.status === 202) return { messageId: null };
    throw new GraphError(`Microsoft Graph refused the mail: HTTP ${res.status}`, res.status, isPermanent(res.status));
  }

  /** The client-credentials token, cached until shortly before it expires. Never throws a raw fetch error. */
  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt) return this.token;
    const url = `${this.endpoints.loginBase ?? LOGIN_BASE}/${encodeURIComponent(this.cfg.tenantId)}/oauth2/v2.0/token`;
    const form = new URLSearchParams({
      client_id: this.cfg.clientId,
      scope: 'https://graph.microsoft.com/.default',
      client_secret: this.cfg.clientSecret,
      grant_type: 'client_credentials',
    });
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
      });
    } catch (e) {
      throw new GraphError(
        e instanceof Error && e.name === 'TimeoutError' ? 'the Microsoft sign-in server did not answer in time' : 'could not reach Microsoft sign-in',
        null,
        false,
      );
    }
    if (!res.ok) throw new GraphError(`Microsoft sign-in refused the Outlook credentials: HTTP ${res.status}`, res.status, isPermanent(res.status));
    const j: unknown = await res.json().catch(() => null);
    const token = (j as { access_token?: unknown } | null)?.access_token;
    const expiresIn = (j as { expires_in?: unknown } | null)?.expires_in;
    if (typeof token !== 'string' || token === '' || typeof expiresIn !== 'number' || expiresIn <= 0) {
      throw new GraphError('Microsoft sign-in answered without a usable token', res.status, false);
    }
    this.token = token;
    this.tokenExpiresAt = Date.now() + Math.max(0, expiresIn * 1000 - TOKEN_MARGIN_MS);
    return token;
  }
}

/** A 4xx refusal (other than 429) will not fix itself by retrying; a 429 or 5xx might. */
function isPermanent(status: number): boolean {
  return status >= 400 && status < 500 && status !== 429;
}
