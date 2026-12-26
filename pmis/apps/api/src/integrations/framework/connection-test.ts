/**
 * Generic connection test (migration 9991): one probe for every connector.
 * The admin configures base URL + test path + auth type in Settings; the test
 * sends the stored credential (API key header, bearer token, or the OAuth
 * access token) to that https endpoint only and classifies the answer:
 * ok / auth_failed (wrong secret) / expired (401 with an expired token, or a
 * locally expired OAuth token) / unreachable / provider_error. The result
 * never contains the secret, the token or the provider body.
 */
import { requestPinnedHttps, resolveWebhookUrl } from '../../common/pinned-https';

export type ConnectionTestStatus = 'ok' | 'auth_failed' | 'expired' | 'unreachable' | 'provider_error' | 'not_configured';

export interface ConnectionTestResult {
  status: ConnectionTestStatus;
  httpStatus: number | null;
  latencyMs: number;
  detail: string;
  checkedAt: string;
}

export interface ConnectionTestInput {
  baseUrl: string;
  testPath: string;
  authType: 'api_key' | 'oauth2' | 'webhook' | 'none';
  /** Decrypted credential to present; null when none is stored. Never returned. */
  credential: string | null;
  /** Header for api_key auth (default Authorization: Bearer). */
  authHeader?: string;
  /** OAuth access-token expiry; an expired token is reported, not sent. */
  credentialExpiresAt?: Date | null;
  /** The provider's own probe method (template-declared); default GET. */
  method?: 'GET' | 'POST';
  /** Probe body for POST identity endpoints (never carries the secret). */
  body?: string;
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal; redirect: 'manual' }) =>
  Promise<{ status: number }>;

const result = (status: ConnectionTestStatus, httpStatus: number | null, started: number, detail: string): ConnectionTestResult => ({
  status, httpStatus, latencyMs: Math.max(0, Date.now() - started), detail, checkedAt: new Date().toISOString(),
});

export async function runConnectionTest(
  input: ConnectionTestInput,
  opts: { fetchFn?: FetchFn; timeoutMs?: number; urlCheck?: (url: string) => Promise<string | null> } = {},
): Promise<ConnectionTestResult> {
  const started = Date.now();
  let url: URL;
  try {
    url = new URL(input.testPath || '/', input.baseUrl.endsWith('/') ? input.baseUrl : `${input.baseUrl}/`);
  } catch {
    return result('not_configured', null, started, 'The base URL or test path is not a valid URL.');
  }
  if (url.protocol !== 'https:') return result('not_configured', null, started, 'Only an https base URL can be tested.');
  if (input.authType !== 'none' && !input.credential) {
    return result('not_configured', null, started, 'No secret or token is stored for this connection yet.');
  }
  if (input.credentialExpiresAt && input.credentialExpiresAt.getTime() <= Date.now()) {
    return result('expired', null, started, 'The stored token has expired. Reconnect or refresh it, then test again.');
  }
  if (opts.urlCheck) {
    const bad = await opts.urlCheck(url.toString());
    if (bad) return result('unreachable', null, started, bad);
  }
  // Default path is pinned: resolve once, validate every address, connect
  // only to those addresses (no DNS-rebinding window, no redirects), so the
  // stored credential can never be steered to a private/internal host.
  let pinned: Awaited<ReturnType<typeof resolveWebhookUrl>> | null = null;
  if (!opts.fetchFn) {
    pinned = await resolveWebhookUrl(url.toString());
    if ('error' in pinned) return result('unreachable', null, started, 'The provider address is not a public https address.');
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (input.credential) {
    if (input.authType === 'api_key' && input.authHeader && input.authHeader.toLowerCase() !== 'authorization') {
      headers[input.authHeader] = input.credential;
    } else if (input.authType !== 'none') {
      headers.Authorization = `Bearer ${input.credential}`;
    }
  }
  let status: number;
  try {
    status = opts.fetchFn
      ? (await opts.fetchFn(url.toString(), {
        method: input.method ?? 'GET', headers, body: input.body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000), redirect: 'manual',
      })).status
      : await requestPinnedHttps((pinned as { target: never }).target, {
        method: input.method ?? 'GET', headers, body: input.body, timeoutMs: opts.timeoutMs ?? 10_000,
      });
  } catch {
    return result('unreachable', null, started, 'The provider could not be reached (DNS, TLS or timeout).');
  }
  if (status >= 200 && status < 300) return result('ok', status, started, 'The provider accepted the stored credential.');
  if (status === 401 || status === 403) {
    return result(input.authType === 'oauth2' ? 'expired' : 'auth_failed', status, started,
      input.authType === 'oauth2'
        ? 'The provider rejected the access token; it is expired or revoked. Reconnect, then test again.'
        : 'The provider rejected the stored secret. Check the secret, then test again.');
  }
  return result('provider_error', status, started, `The provider answered ${status}.`);
}
