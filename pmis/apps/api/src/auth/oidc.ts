import { createHash, createHmac, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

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
  /** The issuer that signed the token (an account is bound by issuer and subject). */
  iss: string;
  sub: string;
  email: string;
  emailVerified: boolean;
  /** The identity token asserted a multi-factor sign-in at the provider (amr). */
  mfa: boolean;
  name: string;
}

const FETCH_TIMEOUT_MS = 10_000;

const MAX_RESPONSE_BYTES = 1_000_000;

/** Exact hosts an operator allowlisted for a legitimate private/on-prem target (env SSO_ISSUER_HOST_ALLOWLIST, comma-separated). */
function hostAllowlisted(host: string): boolean {
  return (process.env.SSO_ISSUER_HOST_ALLOWLIST ?? '').split(',').map((s) => s.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean).includes(host.toLowerCase());
}

function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().split('%')[0]!.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
  const v4 = a.split('.').map(Number);
  if (v4.length === 4 && v4.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) {
    return v4[0] === 10 || v4[0] === 127 || v4[0] === 0 || (v4[0] === 172 && v4[1]! >= 16 && v4[1]! <= 31)
      || (v4[0] === 192 && v4[1] === 168) || (v4[0] === 169 && v4[1] === 254)
      || (v4[0] === 100 && v4[1]! >= 64 && v4[1]! <= 127) || v4[0]! >= 224
      || (v4[0] === 192 && v4[1] === 0) || (v4[0] === 198 && (v4[1] === 18 || v4[1] === 19 || v4[1] === 51))
      || (v4[0] === 203 && v4[1] === 0);
  }
  // IPv6: expand `::` so range checks see real hextets (loopback/unspecified, ULA, link-local, multicast,
  // documentation, discard, NAT64 well-known prefix).
  const halves = a.split('::');
  if (halves.length > 2) return true;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const parts = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  if (parts.length !== 8) return true;
  const h = parts.map((x) => Number.parseInt(x || '0', 16));
  if (h.some((x) => !Number.isInteger(x) || x < 0 || x > 0xffff)) return true;
  const mapped = h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff;
  if (mapped) return isPrivateAddress(`${h[6]! >> 8}.${h[6]! & 0xff}.${h[7]! >> 8}.${h[7]! & 0xff}`);
  return h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1)
    || (h[0]! & 0xfe00) === 0xfc00 || (h[0]! & 0xffc0) === 0xfe80 || (h[0]! & 0xff00) === 0xff00
    || (h[0] === 0x2001 && h[1] === 0x0db8) || (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0)
    || (h[0] === 0x0064 && h[1] === 0xff9b);
}

/**
 * SSRF guard for an operator-configured URL (same shape as the mailbox guard on #1917): https only, no URL
 * credentials, port 443 unless the exact host is allowlisted, resolve once and refuse loopback/private/
 * link-local/metadata/reserved targets unless allowlisted, then pin the connection to the validated addresses
 * (no DNS-rebinding window), verify TLS for the original host, never follow redirects, cap time and size.
 */
async function guardedHttps(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; text: string }> {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('oidc: bad url'); }
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const allowlisted = hostAllowlisted(host);
  if (u.protocol !== 'https:' || !host || u.username || u.password || u.hash) throw new Error('oidc: url not allowed');
  if (u.port && u.port !== '443' && !allowlisted) throw new Error('oidc: port not allowed');
  if (!allowlisted && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))) {
    throw new Error('oidc: host not allowed');
  }
  const { lookup } = await import('node:dns/promises');
  const addrs = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : (await lookup(host, { all: true, verbatim: true })).map((x) => ({ address: x.address, family: x.family }));
  if (addrs.length === 0) throw new Error('oidc: host did not resolve');
  if (!allowlisted && addrs.some((x) => isPrivateAddress(x.address))) throw new Error('oidc: host not allowed');
  const pinnedLookup = ((_hostname: string, options: { all?: boolean }, callback: (err: Error | null, address?: unknown, family?: number) => void) => {
    if (options?.all) callback(null, addrs);
    else callback(null, addrs[0]!.address, addrs[0]!.family);
  }) as LookupFunction;
  return await new Promise((resolve, reject) => {
    const req = httpsRequest({
      hostname: host,
      port: u.port ? Number(u.port) : 443,
      path: `${u.pathname}${u.search}`,
      method: init.method ?? 'GET',
      headers: { ...(init.headers ?? {}), ...(init.body ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) },
      lookup: pinnedLookup,
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: true,
      timeout: FETCH_TIMEOUT_MS,
    }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > MAX_RESPONSE_BYTES) { req.destroy(new Error('oidc: answer too large')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('oidc: timeout')));
    req.on('error', reject);
    req.end(init.body);
  });
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await guardedHttps(url, { headers: { accept: 'application/json' } });
  if (res.status < 200 || res.status >= 300) throw new Error(`oidc fetch ${res.status}`);
  const j = JSON.parse(res.text) as unknown;
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('oidc fetch: not an object');
  return j as Record<string, unknown>;
}

/** The discovery document of the configured issuer (`<issuer>/.well-known/openid-configuration`). */
export async function fetchDiscovery(issuerUrl: string): Promise<OidcDiscovery> {
  const base = issuerUrl.replace(/\/+$/, '');
  let issuer: URL;
  try { issuer = new URL(base); } catch { throw new Error('oidc discovery: bad issuer'); }
  if (issuer.search || issuer.hash) throw new Error('oidc discovery: bad issuer');
  const doc = await getJson(`${base}/.well-known/openid-configuration`);
  const str = (k: string): string => (typeof doc[k] === 'string' ? (doc[k] as string) : '');
  const d = { issuer: str('issuer'), authorization_endpoint: str('authorization_endpoint'), token_endpoint: str('token_endpoint'), jwks_uri: str('jwks_uri') };
  for (const [k, v] of Object.entries(d)) {
    if (!v) throw new Error(`oidc discovery: missing ${k}`);
    if (k !== 'issuer') {
      let endpoint: URL;
      try { endpoint = new URL(v); } catch { throw new Error(`oidc discovery: missing ${k}`); }
      if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) throw new Error(`oidc discovery: missing ${k}`);
    }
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
  const res = await guardedHttps(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: body.toString(),
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`oidc token ${res.status}`);
  const j = JSON.parse(res.text) as { id_token?: unknown };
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
  // The linking identifier is the `email` claim only (P-L3). preferred_username is a display handle, not a verified address: never used, even when email_verified is true.
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (!sub || !iss || !email || email.length > 254) throw new Error('oidc id_token: identity');
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 120) : email.split('@')[0]!;
  return { iss, sub, email, emailVerified: payload.email_verified === true, mfa, name };
}
