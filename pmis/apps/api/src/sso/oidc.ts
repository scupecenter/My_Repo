import * as client from 'openid-client';
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, type JWK } from 'jose';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { isEmailLike } from '../common/zod';

/**
 * OIDC (9632, architecture item 23): ONE stack on the certified library.
 * `openid-client` (OpenID Certified relying party) builds the authorization
 * URL, runs the authorization-code grant and validates the id_token
 * (signature through its JWKS fetch, issuer, audience, expiry, nonce, azp);
 * `jose` (the same author's JOSE library) verifies an id_token against an
 * already-fetched key set. No hand-rolled JWT, PKCE or token-endpoint code
 * remains. Two issuers, both entered in Settings: Microsoft Entra ID
 * (tenant-specific https://login.microsoftonline.com/{tenant}/v2.0, every
 * discovery URL pinned to that host) and a generic OIDC issuer URL (https
 * only, private/link-local hosts refused, discovery issuer must match
 * exactly, endpoints https).
 *
 * Transport stays ours on purpose: every outbound OIDC request (discovery,
 * JWKS, token exchange, secret probe) goes through the pinned-HTTPS engine
 * as the library's customFetch — the host is resolved once, every address
 * must be public, and the socket connects only to those checked addresses,
 * so DNS rebinding cannot steer it to a private address. A rogue discovery
 * document cannot redirect the token exchange or the key fetch to a private
 * address either. The discovery document itself is fetched through that
 * transport and checked here (Entra answers a domain tenant with the GUID
 * issuer, which the library's exact-issuer discovery would refuse); the
 * validated metadata then configures the library for everything else.
 */

const ENTRA_HOST = 'login.microsoftonline.com';
const ENTRA_ISSUER = (tenant: string): string => `https://${ENTRA_HOST}/${tenant}/v2.0`;
/** An Entra tenant id (a GUID) or its domain (for example contoso.onmicrosoft.com). */
const TENANT_RE = /^(?:[0-9a-fA-F-]{36}|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})$/;

const FETCH_TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 512_000;

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
  userinfo_endpoint?: string;
  /** The rest of the validated discovery document, handed to the library as server metadata. */
  metadata: Record<string, unknown>;
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  return h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd');
}

function isHttpsPublicUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !isPrivateHost(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

function isEntraUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname === ENTRA_HOST;
  } catch {
    return false;
  }
}

/**
 * One pinned-HTTPS request to the identity provider: resolve once, refuse any non-public
 * address, connect only to the checked addresses (no DNS-rebinding window), never follow a
 * redirect (a 3xx comes back as its status), 10 seconds, body capped. Throws on a refused
 * address or a connection/TLS/timeout failure; the caller maps that to its own failure.
 */
async function pinnedOidcRequest(
  url: string, opts: { method: string; headers: Record<string, string>; body?: string },
): Promise<{ status: number; body: Record<string, unknown> | null; raw: Buffer }> {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error('The request to the identity provider failed.');
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: opts.method, headers: opts.headers, body: opts.body,
    timeoutMs: FETCH_TIMEOUT_MS, maxResponseBytes: MAX_JSON_BYTES,
  });
  let body: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(res.body.toString('utf8')) as unknown;
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch { body = null; }
  return { status: res.status, body, raw: res.body };
}

/**
 * The library's fetch, pinned: openid-client calls this for the JWKS and the
 * token endpoint; the answer is the pinned engine's, never a redirect chase
 * and never a second DNS resolution. Only https public URLs are fetched.
 */
const pinnedFetch: client.CustomFetch = async (url, options) => {
  const target = String(url);
  if (!isHttpsPublicUrl(target)) throw new Error('The request to the identity provider failed.');
  const headers: Record<string, string> = {};
  const rawHeaders = (options?.headers ?? {}) as Record<string, string> | Array<[string, string]>;
  if (Array.isArray(rawHeaders)) for (const [k, v] of rawHeaders) headers[k] = v;
  else for (const [k, v] of Object.entries(rawHeaders)) headers[k] = String(v);
  let body: string | undefined;
  if (typeof options?.body === 'string') body = options.body;
  else if (options?.body instanceof URLSearchParams) body = options.body.toString();
  else if (options?.body != null) body = String(options.body);
  const res = await pinnedOidcRequest(target, {
    method: options?.method ?? 'GET', headers, body,
  });
  return new Response(res.raw, {
    status: res.status,
    headers: { 'content-type': 'application/json' },
  });
};

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  let res: { status: number; body: Record<string, unknown> | null };
  try {
    res = await pinnedOidcRequest(url, { method: 'GET', headers: { Accept: 'application/json' } });
  } catch {
    throw new Error('The request to the identity provider failed.');
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`The identity provider answered ${res.status}.`);
  if (!res.body) throw new Error('The answer from the identity provider is not JSON.');
  return res.body;
}

const TENANT_GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * The tenant GUID inside an Entra issuer URL, or '' when the issuer is not Entra's.
 * Entra answers discovery for a domain tenant (contoso.onmicrosoft.com) with the GUID
 * issuer, so the GUID is read from the verified issuer, never assumed from the entry.
 */
export function entraIssuerTenant(issuer: string): string {
  const m = /^https:\/\/login\.microsoftonline\.com\/([0-9a-fA-F-]{36})\/v2\.0$/.exec(issuer);
  return m && TENANT_GUID_RE.test(m[1]!) ? m[1]!.toLowerCase() : '';
}

/** A discovery issuer is this tenant's: exact for a GUID tenant; for a domain tenant the GUID issuer Entra returns. */
export function entraDiscoveryIssuerOk(tenant: string, issuer: unknown): issuer is string {
  if (typeof issuer !== 'string') return false;
  if (TENANT_GUID_RE.test(tenant)) return issuer === ENTRA_ISSUER(tenant.toLowerCase()) || issuer === ENTRA_ISSUER(tenant);
  return entraIssuerTenant(issuer) !== '';
}

function checkedDiscovery(doc: Record<string, unknown>, issuer: string): OidcDiscovery {
  const challenges = doc.code_challenge_methods_supported;
  if (!Array.isArray(challenges) || !challenges.includes('S256')) throw new Error('The provider does not support PKCE (S256).');
  const responses = doc.response_types_supported;
  if (!Array.isArray(responses) || !responses.includes('code')) throw new Error('The provider does not support the authorization code flow.');
  return {
    issuer,
    authorization_endpoint: doc.authorization_endpoint as string,
    token_endpoint: doc.token_endpoint as string,
    jwks_uri: doc.jwks_uri as string,
    ...(typeof doc.end_session_endpoint === 'string' ? { end_session_endpoint: doc.end_session_endpoint } : {}),
    metadata: doc,
  };
}

/** The OpenID discovery document of one tenant, checked against the tenant it was asked for. */
export async function fetchDiscovery(tenant: string): Promise<OidcDiscovery> {
  if (!TENANT_RE.test(tenant)) throw new Error('The tenant id is a GUID or a domain.');
  const doc = await fetchJson(`${ENTRA_ISSUER(tenant)}/.well-known/openid-configuration`);
  const issuer = doc.issuer;
  if (!entraDiscoveryIssuerOk(tenant, issuer)) throw new Error('The issuer does not match the tenant.');
  if (!isEntraUrl(doc.authorization_endpoint) || !isEntraUrl(doc.token_endpoint) || !isEntraUrl(doc.jwks_uri)
      || (doc.end_session_endpoint !== undefined && !isEntraUrl(doc.end_session_endpoint))) {
    throw new Error('The discovery document names an endpoint outside login.microsoftonline.com.');
  }
  return checkedDiscovery(doc, issuer as string);
}

/**
 * The OpenID discovery document of a generic issuer entered in Settings: https issuer, the
 * document's issuer must match it exactly, and every endpoint is an https public URL.
 */
export async function fetchGenericDiscovery(issuerUrl: string): Promise<OidcDiscovery> {
  const issuer = issuerUrl.trim().replace(/\/$/, '');
  if (!isHttpsPublicUrl(issuer)) throw new Error('The OIDC issuer URL is an https address of the identity provider.');
  const doc = await fetchJson(`${issuer}/.well-known/openid-configuration`);
  if (doc.issuer !== issuer) throw new Error('The discovery issuer does not match the entered issuer URL.');
  if (!isHttpsPublicUrl(doc.authorization_endpoint) || !isHttpsPublicUrl(doc.token_endpoint)
      || !isHttpsPublicUrl(doc.jwks_uri)
      || (doc.end_session_endpoint !== undefined && !isHttpsPublicUrl(doc.end_session_endpoint))) {
    throw new Error('The discovery document names an endpoint that is not an https public address.');
  }
  return checkedDiscovery(doc, issuer);
}

/**
 * The certified library configured from the validated discovery document.
 * Client authentication is client_secret_post, exactly as registered in
 * Settings; the pinned fetch above is the only transport it ever uses.
 */
function oidcConfiguration(
  discovery: OidcDiscovery, clientId: string, clientSecret: string,
): client.Configuration {
  const config = new client.Configuration(
    discovery.metadata as client.ServerMetadata, clientId, clientSecret,
    clientSecret ? client.ClientSecretPost(clientSecret) : client.None(),
  );
  config[client.customFetch] = pinnedFetch;
  config.timeout = FETCH_TIMEOUT_MS / 1000;
  // The library validates id_token claims by default but its JWS signature
  // only on request (TLS to the token endpoint is the default proof). This
  // product always requires the signature too, against the provider JWKS
  // fetched through the pinned transport.
  client.enableNonRepudiationChecks(config);
  return config;
}

/** The authorization URL (code flow, PKCE S256, state + nonce) built by the library. */
export function buildOidcAuthorizationUrl(
  discovery: OidcDiscovery,
  opts: { clientId: string; redirectUri: string; scope: string; state: string; nonce: string; codeChallenge: string },
): string {
  const config = oidcConfiguration(discovery, opts.clientId, '');
  return client.buildAuthorizationUrl(config, {
    redirect_uri: opts.redirectUri,
    scope: opts.scope,
    state: opts.state,
    nonce: opts.nonce,
    code_challenge: opts.codeChallenge,
    code_challenge_method: 'S256',
  }).toString();
}

/**
 * RP-initiated logout (OpenID Connect RP-Initiated Logout 1.0): the provider
 * end-session URL for the signed-in person, built by the library. No id_token
 * is stored, so the client_id names this application and
 * post_logout_redirect_uri (registered by the admin at the provider, shown in
 * Settings) brings the browser back to the sign-in page; the local sessions
 * are revoked before this redirect. A relative post-logout value is omitted:
 * the provider would refuse it and strand the browser on its error page.
 */
export function buildOidcLogoutUrl(discovery: OidcDiscovery, clientId: string, postLogoutRedirectUri: string): string {
  const config = oidcConfiguration(discovery, clientId, '');
  return client.buildEndSessionUrl(config, {
    client_id: clientId,
    ...(/^https?:\/\//.test(postLogoutRedirectUri)
      ? { post_logout_redirect_uri: postLogoutRedirectUri } : {}),
  }).toString();
}

/** Discovery plus a key-set fetch (the test-connection check): the issuer answers and its keys load. */
export async function checkDiscovery(tenant: string, issuerUrl = ''): Promise<{ issuer: string; jwksOk: boolean; tokenEndpoint: string; discovery: OidcDiscovery }> {
  const d = issuerUrl.trim() ? await fetchGenericDiscovery(issuerUrl) : await fetchDiscovery(tenant);
  let jwksOk: boolean;
  try {
    await fetchJwks(d.jwks_uri);
    jwksOk = true;
  } catch {
    jwksOk = false;
  }
  return { issuer: d.issuer, jwksOk, tokenEndpoint: d.token_endpoint, discovery: d };
}

export type ClientSecretProbe =
  | { ok: true; code: 'secret_accepted' }
  | { ok: false; code: 'secret_rejected' | 'redirect_uri_mismatch' | 'probe_unreachable' | 'probe_unexpected' };

/**
 * Reads the token-endpoint answer to a deliberately bogus authorization code. A provider that
 * authenticated the client (the stored secret is right) refuses the code itself
 * (invalid_grant); a wrong secret is refused as invalid_client before the code is looked at.
 * A redirect_uri complaint means the secret was never judged, so it is its own failure: the
 * admin registers the redirect URI shown in Settings at the provider, then tests again.
 */
export function classifyClientSecretProbe(status: number, body: Record<string, unknown> | null): ClientSecretProbe {
  const error = typeof body?.error === 'string' ? body.error : '';
  const description = typeof body?.error_description === 'string' ? body.error_description : '';
  if (status >= 200 && status < 300) return { ok: false, code: 'probe_unexpected' };
  if (/redirect/i.test(description) && (error === 'invalid_request' || error === 'invalid_grant')) {
    return { ok: false, code: 'redirect_uri_mismatch' };
  }
  if (error === 'invalid_client' || error === 'unauthorized_client' || /AADSTS7000215|AADSTS7000222/.test(description)) {
    return { ok: false, code: 'secret_rejected' };
  }
  if (error === 'invalid_grant') return { ok: true, code: 'secret_accepted' };
  if (status >= 500) return { ok: false, code: 'probe_unreachable' };
  return { ok: false, code: 'probe_unexpected' };
}

/**
 * The live client-secret check behind the OIDC test connection: the stored
 * secret is presented to the verified discovery token endpoint with a
 * random, invalid code through the library's grant request
 * (client_secret_post, exactly like the callback). Nothing is issued and no
 * secret leaves this server except to the provider it belongs to; a wrong
 * secret now fails the test instead of the first sign-in.
 */
export async function probeOidcClientSecret(
  discovery: OidcDiscovery, clientId: string, clientSecret: string, redirectUri: string,
): Promise<ClientSecretProbe> {
  if (!isHttpsPublicUrl(discovery.token_endpoint)) return { ok: false, code: 'probe_unreachable' };
  try {
    await client.genericGrantRequest(
      oidcConfiguration(discovery, clientId, clientSecret), 'authorization_code',
      {
        code: `settings-test-${client.randomState()}`,
        redirect_uri: redirectUri,
      },
    );
    return { ok: false, code: 'probe_unexpected' };
  } catch (e) {
    const err = e as { error?: unknown; error_description?: unknown; status?: unknown; cause?: unknown };
    const cause = (err.cause ?? {}) as { error?: unknown; error_description?: unknown; status?: unknown };
    const body: Record<string, unknown> = {
      error: typeof err.error === 'string' ? err.error : cause.error,
      error_description: typeof err.error_description === 'string' ? err.error_description : cause.error_description,
    };
    const status = typeof err.status === 'number' ? err.status
      : typeof cause.status === 'number' ? cause.status : 0;
    if (typeof body.error !== 'string') return { ok: false, code: 'probe_unreachable' };
    return classifyClientSecretProbe(status || 400, body);
  }
}

const jwksCache = new Map<string, { at: number; keys: JWK[] }>();
const JWKS_TTL_MS = 10 * 60_000;

async function fetchJwks(uri: string, force = false): Promise<JWK[]> {
  const cached = jwksCache.get(uri);
  if (!force && cached && Date.now() - cached.at < JWKS_TTL_MS) return cached.keys;
  const doc = await fetchJson(uri);
  const keys = doc.keys;
  if (!Array.isArray(keys)) throw new Error('The key set has no keys.');
  const parsed = keys.filter((k): k is JWK => !!k && typeof k === 'object' && (k as JWK).kty === 'RSA');
  jwksCache.set(uri, { at: Date.now(), keys: parsed });
  return parsed;
}

/**
 * The only post-sign-in destinations the identity doors accept: an internal path.
 * A backslash path (/\host) is refused too: browsers normalise it to a protocol-relative
 * URL, which would turn the sign-in return into an open redirect.
 */
export function safeRedirectAfter(value: unknown): string {
  if (typeof value !== 'string' || !value || value.includes('\\')
    || [...value].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f)) return '/';
  return value === '/' || /^\/[^/]/.test(value) ? value : '/';
}

export interface VerifiedIdToken {
  sub: string;
  email: string;
  name: string;
  tenantId: string;
  sid: string;
  groups: string[];
  groupsOverage: boolean;
}

export interface IdTokenOpts { issuer: string; clientId: string; tenantId: string; nonce: string; jwksUri: string }

/**
 * The product claims read from a library-verified id_token: tenant, verified
 * email, groups (overage audited, never guessed) and the Entra session id.
 * Signature/issuer/audience/expiry/nonce are the library's checks, done
 * before this is called; everything here is a claim the product itself
 * requires on top.
 */
function verifiedFromClaims(claims: Record<string, unknown>, opts: { tenantId: string }): VerifiedIdToken {
  if (opts.tenantId && claims.tid !== opts.tenantId) throw new Error('The id token tenant does not match.');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('The id token has no subject.');
  const email = claims.email ?? claims.preferred_username;
  if (typeof email !== 'string' || !isEmailLike(email)) throw new Error('The id token has no email.');
  if (claims.email_verified === false) throw new Error('The email in the id token is not verified.');
  return {
    sub: claims.sub,
    email: email.toLowerCase(),
    name: typeof claims.name === 'string' ? claims.name : '',
    tenantId: typeof claims.tid === 'string' ? claims.tid : '',
    sid: typeof claims.sid === 'string' ? claims.sid : '',
    groups: Array.isArray(claims.groups)
      ? claims.groups.filter((g): g is string => typeof g === 'string').slice(0, 200)
      : [],
    // Entra omits a large groups claim and points at Graph instead (_claim_names/_claim_sources).
    groupsOverage: typeof claims._claim_names === 'object' && claims._claim_names !== null
      && 'groups' in (claims._claim_names as Record<string, unknown>),
  };
}

/**
 * The callback exchange, end to end through the certified library: the code
 * is redeemed at the token endpoint (pinned transport, client_secret_post,
 * PKCE verifier), and the id_token is validated by the library — RS256
 * signature against the provider JWKS, issuer, audience, expiry, nonce and
 * azp — before the product claims are read. State was already consumed
 * single-use by the caller; the library is also given it to check.
 */
export async function exchangeOidcCode(
  discovery: OidcDiscovery,
  opts: {
    clientId: string; clientSecret: string; code: string; state: string;
    nonce: string; codeVerifier: string; redirectUri: string; tenantId: string;
  },
): Promise<VerifiedIdToken> {
  const config = oidcConfiguration(discovery, opts.clientId, opts.clientSecret);
  const currentUrl = new URL(opts.redirectUri);
  currentUrl.searchParams.set('code', opts.code);
  currentUrl.searchParams.set('state', opts.state);
  const tokens = await client.authorizationCodeGrant(config, currentUrl, {
    expectedState: opts.state,
    pkceCodeVerifier: opts.codeVerifier,
    expectedNonce: opts.nonce,
    idTokenExpected: true,
  }, { redirect_uri: opts.redirectUri });
  const claims = tokens.claims();
  if (!claims) throw new Error('The token answer has no id token.');
  return verifiedFromClaims(claims as Record<string, unknown>, { tenantId: opts.tenantId });
}

/**
 * The RS256 id_token checks against an already-fetched
 * key set, verified by `jose` (RS256 only; an unknown kid is refused, never
 * silently verified against another key). Error wording is this product's,
 * mapped from the library's failure so callers and audits stay stable.
 */
export async function verifyIdTokenWithKeys(idToken: string, opts: IdTokenOpts, keys: JWK[]): Promise<VerifiedIdToken> {
  let header: { alg?: string; kid?: string };
  try {
    header = decodeProtectedHeader(idToken);
  } catch {
    throw new Error('The id token is not JSON.');
  }
  if (header.alg !== 'RS256') throw new Error('The id token is not RS256.');
  if (typeof header.kid === 'string' && header.kid && !keys.some((k) => k.kid === header.kid)) {
    throw new Error('No signing key matches the id token.');
  }
  let claims: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, createLocalJWKSet({ keys }), {
      algorithms: ['RS256'],
      issuer: opts.issuer,
      audience: opts.clientId,
      clockTolerance: 0,
    });
    claims = verified.payload as Record<string, unknown>;
  } catch (e) {
    const err = e as { code?: string; claim?: string; reason?: string };
    if (err.code === 'ERR_JWKS_NO_MATCHING_KEY') throw new Error('No signing key matches the id token.', { cause: e });
    if (err.code === 'ERR_JWT_EXPIRED') throw new Error('The id token is expired.', { cause: e });
    if (err.code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
      if (err.claim === 'iss') throw new Error('The id token issuer does not match.', { cause: e });
      if (err.claim === 'aud') throw new Error('The id token audience does not match.', { cause: e });
      if (err.claim === 'nbf') throw new Error('The id token is not yet valid.', { cause: e });
      if (err.claim === 'exp') throw new Error('The id token is expired.', { cause: e });
      throw new Error('The id token claims do not match.', { cause: e });
    }
    if (err.code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' || err.code === 'ERR_JWS_INVALID') {
      throw new Error('The id token signature does not match.', { cause: e });
    }
    throw new Error('The id token signature does not match.', { cause: e });
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.iat !== 'number' || claims.iat > now + 300) throw new Error('The id token was issued in the future.');
  const aud = claims.aud;
  if (Array.isArray(aud) && aud.length > 1 && claims.azp !== opts.clientId) throw new Error('The id token authorized party does not match.');
  if (claims.nonce !== opts.nonce) throw new Error('The id token nonce does not match.');
  return verifiedFromClaims(claims, { tenantId: opts.tenantId });
}

/** PKCE (S256) from the library: the verifier stays in the login state, the challenge goes to the provider. */
export async function newPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = client.randomPKCECodeVerifier();
  return { verifier, challenge: await client.calculatePKCECodeChallenge(verifier) };
}

export const newState = (): string => client.randomState();
export const newNonce = (): string => client.randomNonce();

/** OIDC UserInfo (pinned https): claims for the access token; sub must match. */
export async function fetchOidcUserinfo(discovery: OidcDiscovery, accessToken: string,
  expectedSub: string): Promise<Record<string, unknown>> {
  const endpoint = discovery.userinfo_endpoint
    ?? (typeof discovery.metadata.userinfo_endpoint === 'string' ? discovery.metadata.userinfo_endpoint : '');
  if (!endpoint || !isHttpsPublicUrl(endpoint)) throw new Error('The identity provider has no usable userinfo endpoint.');
  const res = await pinnedOidcRequest(endpoint, {
    method: 'GET', headers: { Accept: 'application/json', authorization: `Bearer ${accessToken}` },
  });
  if (res.status < 200 || res.status >= 300 || !res.body) {
    throw new Error(`The identity provider answered ${res.status} at userinfo.`);
  }
  if (expectedSub && res.body.sub !== expectedSub) throw new Error('The userinfo subject does not match the id token.');
  return res.body;
}
/** OIDC refresh-token grant (pinned https, client_secret_post). */
export async function refreshOidcToken(discovery: OidcDiscovery, opts: {
  clientId: string; clientSecret: string; refreshToken: string;
}): Promise<{ accessToken: string; refreshToken: string | null; expiresIn: number | null; idToken: string | null }> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token', refresh_token: opts.refreshToken,
    client_id: opts.clientId, client_secret: opts.clientSecret,
  }).toString();
  const res = await pinnedOidcRequest(discovery.token_endpoint, {
    method: 'POST', headers: { Accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body,
  });
  if (res.status < 200 || res.status >= 300 || !res.body || typeof res.body.access_token !== 'string') {
    throw new Error(`The identity provider answered ${res.status} at the token endpoint.`);
  }
  return {
    accessToken: res.body.access_token,
    refreshToken: typeof res.body.refresh_token === 'string' ? res.body.refresh_token : null,
    expiresIn: typeof res.body.expires_in === 'number' ? res.body.expires_in : null,
    idToken: typeof res.body.id_token === 'string' ? res.body.id_token : null,
  };
}
export const OIDC_BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
/** Back-channel logout token claims check (signature verified by caller JWKS). */
export function backchannelLogoutClaimsOk(claims: Record<string, unknown>, issuer: string,
  clientId: string, nowSeconds: number): { ok: boolean; sid: string | null; sub: string | null; reason: string } {
  const sid = typeof claims.sid === 'string' ? claims.sid : null;
  const sub = typeof claims.sub === 'string' ? claims.sub : null;
  if (claims.iss !== issuer) return { ok: false, sid, sub, reason: 'issuer_mismatch' };
  const aud = claims.aud;
  if (aud !== clientId && !(Array.isArray(aud) && aud.includes(clientId))) return { ok: false, sid, sub, reason: 'audience_mismatch' };
  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) return { ok: false, sid, sub, reason: 'expired' };
  if ('nonce' in claims) return { ok: false, sid, sub, reason: 'nonce_present' };
  const events = claims.events as Record<string, unknown> | undefined;
  if (!events || !(OIDC_BACKCHANNEL_LOGOUT_EVENT in events)) return { ok: false, sid, sub, reason: 'event_missing' };
  if (!sid && !sub) return { ok: false, sid, sub, reason: 'no_sid_or_sub' };
  return { ok: true, sid, sub, reason: 'ok' };
}
