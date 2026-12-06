import { createHash, createHmac, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The OpenID Connect client of SSO sign-in (N-065, migration 0906). Hand-rolled on node crypto: discovery, the JWKS and
 * the RS256 identity-token check, no new dependency. Everything here talks only to the issuer the System Admin saved.
 */

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

export interface OidcIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  /** The identity token asserted a multi-factor sign-in at the provider (amr). */
  mfa: boolean;
  name: string;
}

const FETCH_TIMEOUT_MS = 10_000;

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`oidc fetch ${res.status}`);
  const j = (await res.json()) as unknown;
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('oidc fetch: not an object');
  return j as Record<string, unknown>;
}

/** The discovery document of the configured issuer (`<issuer>/.well-known/openid-configuration`). */
export async function fetchDiscovery(issuerUrl: string): Promise<OidcDiscovery> {
  const base = issuerUrl.replace(/\/+$/, '');
  const doc = await getJson(`${base}/.well-known/openid-configuration`);
  const str = (k: string): string => (typeof doc[k] === 'string' ? (doc[k] as string) : '');
  const d = { issuer: str('issuer'), authorization_endpoint: str('authorization_endpoint'), token_endpoint: str('token_endpoint'), jwks_uri: str('jwks_uri') };
  for (const [k, v] of Object.entries(d)) {
    if (!v || (k !== 'issuer' && !/^https:\/\//i.test(v))) throw new Error(`oidc discovery: missing ${k}`);
  }
  // The issuer in the document must be the configured one (a redirect to another issuer is not followed silently).
  if (d.issuer.replace(/\/+$/, '') !== base) throw new Error('oidc discovery: issuer mismatch');
  return d;
}

interface Jwk { kty?: string; kid?: string; use?: string; alg?: string; n?: string; e?: string }

async function fetchJwks(jwksUri: string): Promise<Jwk[]> {
  const doc = await getJson(jwksUri);
  const keys = (doc as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) throw new Error('oidc jwks: no keys');
  return keys.filter((k): k is Jwk => !!k && typeof k === 'object');
}

const b64url = (b: Buffer): string => b.toString('base64url');
const fromB64url = (s: string): Buffer => Buffer.from(s, 'base64url');

export function newState(): string { return b64url(randomBytes(32)); }
export function newNonce(): string { return b64url(randomBytes(24)); }
export function stateHash(state: string): string { return createHash('sha256').update(state).digest('hex'); }

/** PKCE (RFC 7636, S256). The verifier is derived from the state with a server key, so no extra column is stored. */
export function pkceVerifier(key: Buffer, state: string): string { return createHmac('sha256', key).update(`pkce:${state}`).digest('base64url'); }
export function pkceChallenge(verifier: string): string { return createHash('sha256').update(verifier).digest('base64url'); }

/** The authorize URL the sign-in button sends the browser to. */
export function authorizeUrl(discovery: OidcDiscovery, clientId: string, redirectUri: string, state: string, nonce: string, scopes: string, loginHint?: string, codeChallenge?: string): string {
  const u = new URL(discovery.authorization_endpoint);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', scopes.trim() || 'openid profile email');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  if (codeChallenge) { u.searchParams.set('code_challenge', codeChallenge); u.searchParams.set('code_challenge_method', 'S256'); }
  // ADR 0002 §9b: a hint goes to the provider only when the caller typed an email-shaped identifier.
  if (loginHint) u.searchParams.set('login_hint', loginHint);
  return u.toString();
}

/** The code-for-token exchange (client_secret_post). */
export async function exchangeCode(tokenEndpoint: string, clientId: string, clientSecret: string, code: string, redirectUri: string, codeVerifier?: string): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
  });
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`oidc token ${res.status}`);
  const j = (await res.json()) as { id_token?: unknown };
  if (typeof j.id_token !== 'string' || !j.id_token) throw new Error('oidc token: no id_token');
  return j.id_token;
}

const safeEq = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Verifies an RS256 identity token against the issuer's JWKS and checks issuer, audience, expiry and the nonce of this
 * attempt. Throws on any failure; an SSO sign-in fails closed.
 */
export async function verifyIdToken(idToken: string, discovery: OidcDiscovery, clientId: string, nonce: string): Promise<OidcIdentity> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('oidc id_token: shape');
  const [h, p, s] = parts as [string, string, string];
  const header = JSON.parse(fromB64url(h).toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256') throw new Error('oidc id_token: alg');
  const payload = JSON.parse(fromB64url(p).toString('utf8')) as Record<string, unknown>;

  const keys = await fetchJwks(discovery.jwks_uri);
  const jwk = keys.find((k) => k.kty === 'RSA' && k.kid === header.kid && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256'));
  if (!jwk) throw new Error('oidc id_token: key not found');
  const key = createPublicKey({ key: jwk as never, format: 'jwk' });
  const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(key, fromB64url(s));
  if (!ok) throw new Error('oidc id_token: signature');

  const nowS = Math.floor(Date.now() / 1000);
  if (payload.iss !== discovery.issuer) throw new Error('oidc id_token: iss');
  const aud = payload.aud;
  if (!(typeof aud === 'string' ? aud === clientId : Array.isArray(aud) && aud.includes(clientId))) throw new Error('oidc id_token: aud');
  if (payload.azp !== undefined && payload.azp !== clientId) throw new Error('oidc id_token: azp');
  if (Array.isArray(aud) && aud.length > 1 && payload.azp !== clientId) throw new Error('oidc id_token: azp');
  if (typeof payload.exp !== 'number' || payload.exp <= nowS - 60) throw new Error('oidc id_token: exp');
  if (typeof payload.nbf === 'number' && payload.nbf > nowS + 60) throw new Error('oidc id_token: nbf');
  if (typeof payload.nonce !== 'string' || !safeEq(payload.nonce, nonce)) throw new Error('oidc id_token: nonce');

  // Accounts are linked by a verified email only. A provider that states email_verified=false is refused. One that sends no claim at all is
  // accepted only for a tenant-specific Microsoft Entra issuer (its emails are the organization's own directory); anything else must say true.
  const entraTenant = /^https:\/\/login\.microsoftonline\.com\/(?!common\/|organizations\/|consumers\/)[0-9a-f-]{36}\/v2\.0\/?$/i.test(discovery.issuer);
  if (payload.email_verified === false || (payload.email_verified !== true && !(entraTenant && payload.email_verified === undefined))) throw new Error('oidc id_token: email not verified');
  const amr = Array.isArray(payload.amr) ? payload.amr.filter((x): x is string => typeof x === 'string') : [];
  const mfa = amr.some((x) => ['mfa', 'otp', 'hwk', 'fido'].includes(x.toLowerCase()));
  // preferred_username is not an email claim: it is used only when email_verified is explicitly true for this token.
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase()
    : payload.email_verified === true && typeof payload.preferred_username === 'string' && payload.preferred_username.includes('@') ? payload.preferred_username.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!sub || !email || email.length > 254) throw new Error('oidc id_token: identity');
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 120) : email.split('@')[0]!;
  return { sub, email, emailVerified: payload.email_verified === true, mfa, name };
}
