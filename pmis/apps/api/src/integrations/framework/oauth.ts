import { createHash, randomBytes } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../../common/pinned-https';

/**
 * Generic OAuth 2.0 authorization-code + PKCE engine (migration 9991), shared
 * by every connector instead of one flow per provider. The admin enters only
 * data in Settings: authorize/token URLs, client id, client secret (vault),
 * scopes and the redirect URI. State is single-use, hashed at rest and
 * expires (enforced by the database door); the code verifier is stored
 * vault-encrypted. Token exchange/refresh classify provider answers without
 * ever echoing a secret or token.
 */
export interface OAuthProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  scopes: string[];
  redirectUri: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  /** Refresh-token expiry when the provider states it (refresh_expires_in). */
  refreshExpiresAt: Date | null;
  scope: string | null;
}

export type OAuthFailure = 'invalid_grant' | 'invalid_client' | 'expired' | 'provider_error' | 'unreachable' | 'rate_limited';

export class OAuthError extends Error {
  readonly failure: OAuthFailure;
  constructor(failure: OAuthFailure, message: string) {
    super(message);
    this.failure = failure;
  }
}

const b64url = (b: Buffer) => b.toString('base64url');

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function newState(): { state: string; stateHash: string } {
  const state = b64url(randomBytes(32));
  return { state, stateHash: createHash('sha256').update(state).digest('hex') };
}

export const hashState = (state: string): string => createHash('sha256').update(state).digest('hex');

export function authorizeUrl(cfg: OAuthProviderConfig, state: string, challenge: string): string {
  const u = new URL(cfg.authorizeUrl);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.clientId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  if (cfg.scopes.length) u.searchParams.set('scope', cfg.scopes.join(' '));
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ status: number; text(): Promise<string>; headers?: { get(name: string): string | null } }>;

async function tokenCallOnce(
  cfg: OAuthProviderConfig, clientSecret: string, form: Record<string, string>, fetchFn: FetchFn | undefined, timeoutMs: number,
): Promise<OAuthTokens> {
  let res: { status: number; text(): Promise<string>; headers?: { get(name: string): string | null } };
  const bodyText = new URLSearchParams({ ...form, client_id: cfg.clientId, client_secret: clientSecret }).toString();
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  try {
    if (fetchFn) {
      res = await fetchFn(cfg.tokenUrl, {
        method: 'POST', headers, body: bodyText, signal: AbortSignal.timeout(timeoutMs),
      });
    } else {
      // Pinned: resolve once, validate every address, connect only there;
      // redirects are never followed, so the client secret / code / refresh
      // token cannot be steered to a private/internal host (SSRF/rebinding).
      const resolved = await resolveWebhookUrl(cfg.tokenUrl);
      if ('error' in resolved) throw new OAuthError('unreachable', 'The provider token endpoint is not a public https address.');
      const pinned = await requestPinnedHttpsBody(resolved.target, {
        method: 'POST', headers, body: bodyText, timeoutMs, maxResponseBytes: 65_536,
      });
      const retryAfter = pinned.headers?.['retry-after'];
      res = { status: pinned.status, text: async () => pinned.body.toString('utf8'),
        headers: { get: (n: string) => (n.toLowerCase() === 'retry-after' ? retryAfter ?? null : null) } };
    }
  } catch (e) {
    if (e instanceof OAuthError) throw e;
    throw new OAuthError('unreachable', 'The provider token endpoint could not be reached.');
  }
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(await res.text()) as Record<string, unknown>; } catch { /* classified below */ }
  if (res.status === 429) {
    const ra = res.headers?.get('retry-after')?.trim();
    const wait = ra && /^[0-9]{1,7}$/.test(ra) ? Math.min(Number(ra), 3600) : 30;
    throw new OAuthError('rate_limited', `The provider token endpoint is rate limited; retry after ${wait}s.`);
  }
  if (res.status < 200 || res.status >= 300 || typeof body.access_token !== 'string' || !body.access_token) {
    const code = typeof body.error === 'string' ? body.error : '';
    if (code === 'invalid_grant') throw new OAuthError('invalid_grant', 'The authorization code or refresh token is invalid, expired or already used.');
    if (code === 'invalid_client' || res.status === 401) throw new OAuthError('invalid_client', 'The provider rejected the client credentials.');
    throw new OAuthError('provider_error', `The provider token endpoint answered ${res.status}.`);
  }
  const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : null;
  const refreshExpiresIn = [body.refresh_expires_in, body.refresh_token_expires_in]
    .find((v): v is number => typeof v === 'number' && v > 0) ?? null;
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    refreshExpiresAt: refreshExpiresIn ? new Date(Date.now() + refreshExpiresIn * 1000) : null,
    scope: typeof body.scope === 'string' ? body.scope : null,
  };
}

/** AUTO-01: bounded adaptive retry on a 429 token answer (Retry-After, capped); other failures stay clean. */
async function tokenCall(
  cfg: OAuthProviderConfig, clientSecret: string, form: Record<string, string>,
  fetchFn: FetchFn | undefined, timeoutMs: number,
): Promise<OAuthTokens> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await tokenCallOnce(cfg, clientSecret, form, fetchFn, timeoutMs);
    } catch (e) {
      last = e;
      if (!(e instanceof OAuthError) || e.failure !== 'rate_limited' || attempt === 2) throw e;
      const wait = Number(/retry after ([0-9]+)s/.exec(e.message)?.[1] ?? 30);
      // A long Retry-After is honoured by not retrying inline: the
      // self-healing tick (or the admin) retries after the window.
      if (wait > 10) throw e;
      await new Promise((r) => { const t = setTimeout(r, wait * 1000); t.unref?.(); });
    }
  }
  throw last;
}

export function exchangeCode(
  cfg: OAuthProviderConfig, clientSecret: string, code: string, verifier: string,
  fetchFn?: FetchFn, timeoutMs = 10_000,
): Promise<OAuthTokens> {
  return tokenCall(cfg, clientSecret, {
    grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri, code_verifier: verifier,
  }, fetchFn, timeoutMs);
}

export function refreshTokens(
  cfg: OAuthProviderConfig, clientSecret: string, refreshToken: string,
  fetchFn?: FetchFn, timeoutMs = 10_000,
): Promise<OAuthTokens> {
  return tokenCall(cfg, clientSecret, { grant_type: 'refresh_token', refresh_token: refreshToken }, fetchFn, timeoutMs);
}

/** Expired (or expiring inside the skew window) access tokens are refreshed before use, never sent. */
export function tokenExpired(expiresAt: Date | null, now = new Date(), skewMs = 60_000): boolean {
  return expiresAt !== null && expiresAt.getTime() - skewMs <= now.getTime();
}
