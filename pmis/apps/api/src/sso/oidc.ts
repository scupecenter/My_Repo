import { createHash, createPublicKey, createVerify, randomBytes } from 'node:crypto';

/**
 * OIDC against Microsoft Entra ID (9632): discovery, PKCE and RS256 id_token verification with the standard
 * library only (no OIDC library in the API dependencies). The issuer is always tenant-specific
 * (https://login.microsoftonline.com/{tenant}/v2.0); every URL the discovery document names must stay on that host,
 * so a rogue discovery document cannot redirect the token exchange or the key fetch elsewhere.
 */

export const ENTRA_HOST = 'login.microsoftonline.com';
export const ENTRA_ISSUER = (tenant: string): string => `https://${ENTRA_HOST}/${tenant}/v2.0`;
/** An Entra tenant id (a GUID) or its domain (for example contoso.onmicrosoft.com). */
export const TENANT_RE = /^(?:[0-9a-fA-F-]{36}|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})$/;

const FETCH_TIMEOUT_MS = 10_000;

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

interface Jwk {
  kty: string;
  kid?: string;
  use?: string;
  n?: string;
  e?: string;
}

const jwksCache = new Map<string, { at: number; keys: Jwk[] }>();
const JWKS_TTL_MS = 10 * 60_000;

function isEntraUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname === ENTRA_HOST;
  } catch {
    return false;
  }
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error', headers: { Accept: 'application/json' } });
  } catch {
    throw new Error(`The request to ${ENTRA_HOST} failed.`);
  }
  if (!res.ok) throw new Error(`The request to ${ENTRA_HOST} answered ${res.status}.`);
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') throw new Error(`The answer from ${ENTRA_HOST} is not JSON.`);
  return body;
}

/** The OpenID discovery document of one tenant, checked against the tenant it was asked for. */
export async function fetchDiscovery(tenant: string): Promise<OidcDiscovery> {
  if (!TENANT_RE.test(tenant)) throw new Error('The tenant id is a GUID or a domain.');
  const doc = await fetchJson(`${ENTRA_ISSUER(tenant)}/.well-known/openid-configuration`);
  const issuer = doc.issuer;
  if (issuer !== ENTRA_ISSUER(tenant)) throw new Error('The issuer does not match the tenant.');
  if (!isEntraUrl(doc.authorization_endpoint) || !isEntraUrl(doc.token_endpoint) || !isEntraUrl(doc.jwks_uri)) {
    throw new Error('The discovery document names an endpoint outside login.microsoftonline.com.');
  }
  const challenges = doc.code_challenge_methods_supported;
  if (!Array.isArray(challenges) || !challenges.includes('S256')) throw new Error('The provider does not support PKCE (S256).');
  const responses = doc.response_types_supported;
  if (!Array.isArray(responses) || !responses.includes('code')) throw new Error('The provider does not support the authorization code flow.');
  return {
    issuer: issuer as string,
    authorization_endpoint: doc.authorization_endpoint as string,
    token_endpoint: doc.token_endpoint as string,
    jwks_uri: doc.jwks_uri as string,
  };
}

/** Discovery plus a key-set fetch (the test-connection check): the issuer answers and its keys load. */
export async function checkDiscovery(tenant: string): Promise<{ issuer: string; jwksOk: boolean }> {
  const d = await fetchDiscovery(tenant);
  let jwksOk = false;
  try {
    await fetchJwks(d.jwks_uri);
    jwksOk = true;
  } catch {
    jwksOk = false;
  }
  return { issuer: d.issuer, jwksOk };
}

async function fetchJwks(uri: string): Promise<Jwk[]> {
  const cached = jwksCache.get(uri);
  if (cached && Date.now() - cached.at < JWKS_TTL_MS) return cached.keys;
  const doc = await fetchJson(uri);
  const keys = doc.keys;
  if (!Array.isArray(keys)) throw new Error('The key set has no keys.');
  const parsed = keys.filter((k): k is Jwk => !!k && typeof k === 'object' && (k as Jwk).kty === 'RSA') as Jwk[];
  jwksCache.set(uri, { at: Date.now(), keys: parsed });
  return parsed;
}

function b64urlDecode(s: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('The token is not base64url.');
  return Buffer.from(s, 'base64url');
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

/** Verifies the RS256 id_token (signature, issuer, audience, expiry, nonce, tenant) and reads the verified email. */
export async function verifyIdToken(idToken: string, opts: { issuer: string; clientId: string; tenantId: string; nonce: string; jwksUri: string }): Promise<VerifiedIdToken> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('The id token has three parts.');
  const [h, p, s] = parts as [string, string, string];
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(b64urlDecode(h).toString('utf8')) as Record<string, unknown>;
    claims = JSON.parse(b64urlDecode(p).toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new Error('The id token is not JSON.');
  }
  if (header.alg !== 'RS256') throw new Error('The id token is not RS256.');
  if (!isEntraUrl(opts.jwksUri)) throw new Error('The key set URL is outside login.microsoftonline.com.');
  const keys = await fetchJwks(opts.jwksUri);
  const key = (typeof header.kid === 'string' ? keys.find((k) => k.kid === header.kid) : undefined) ?? keys[0];
  if (!key?.n || !key.e) throw new Error('No signing key matches the id token.');
  let ok = false;
  try {
    const pub = createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' });
    ok = createVerify('SHA256').update(`${h}.${p}`).verify(pub, b64urlDecode(s));
  } catch {
    ok = false;
  }
  if (!ok) throw new Error('The id token signature does not match.');
  if (claims.iss !== opts.issuer) throw new Error('The id token issuer does not match.');
  const aud = claims.aud;
  if (aud !== opts.clientId && !(Array.isArray(aud) && aud.includes(opts.clientId))) throw new Error('The id token audience does not match.');
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= now) throw new Error('The id token is expired.');
  if (typeof claims.iat !== 'number' || claims.iat > now + 300) throw new Error('The id token was issued in the future.');
  if (claims.nonce !== opts.nonce) throw new Error('The id token nonce does not match.');
  if (claims.tid !== opts.tenantId) throw new Error('The id token tenant does not match.');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('The id token has no subject.');
  const email = claims.email ?? claims.preferred_username;
  if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('The id token has no email.');
  if (claims.email_verified === false) throw new Error('The email in the id token is not verified.');
  return {
    sub: claims.sub,
    email: email.toLowerCase(),
    name: typeof claims.name === 'string' ? claims.name : '',
    tenantId: claims.tid as string,
    sid: typeof claims.sid === 'string' ? claims.sid : '',
    groups: Array.isArray(claims.groups)
      ? claims.groups.filter((g): g is string => typeof g === 'string').slice(0, 200)
      : [],
    // Entra omits a large groups claim and points at Graph instead (_claim_names/_claim_sources).
    groupsOverage: typeof claims._claim_names === 'object' && claims._claim_names !== null
      && 'groups' in (claims._claim_names as Record<string, unknown>),
  };
}

/** PKCE (S256): the verifier stays in the login state, the challenge goes to the provider. */
export function newPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export const newState = (): string => randomBytes(32).toString('base64url');
export const newNonce = (): string => randomBytes(32).toString('base64url');
