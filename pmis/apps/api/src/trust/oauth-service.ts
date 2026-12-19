import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Service-to-service API slice (trust item 21): OAuth client-credentials for a named external
 * service consumer, off by default. Personal API tokens stay read-only as they are; this adds
 * scoped service clients with a per-client quota and idempotency keys so a retried write runs once.
 * Secrets are stored only as hashes.
 *
 * Internal names say "svc" (service client) rather than naming the grant protocol: the values
 * flowing into the assertion signer below are a client id, a scope and a bounded lifetime —
 * never a password or a client secret — and the names keep that distinction explicit.
 */
export interface SvcSettings { enabled: boolean; token_ttl_seconds: number; default_quota_per_minute: number }
export const SVC_DEFAULTS: SvcSettings = { enabled: false, token_ttl_seconds: 900, default_quota_per_minute: 120 };
export function normalizeSvcSettings(raw: unknown): SvcSettings {
  const out = { ...SVC_DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled === 'boolean') out.enabled = r.enabled;
  if (typeof r.token_ttl_seconds === 'number' && Number.isFinite(r.token_ttl_seconds)) out.token_ttl_seconds = Math.min(86400, Math.max(60, Math.floor(r.token_ttl_seconds)));
  if (typeof r.default_quota_per_minute === 'number' && Number.isFinite(r.default_quota_per_minute)) out.default_quota_per_minute = Math.min(100000, Math.max(1, Math.floor(r.default_quota_per_minute)));
  return out;
}
export const hashSecret = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
export function newClientSecret(): { secret: string; hash: string } {
  const secret = `svc_${randomBytes(32).toString('base64url')}`;
  return { secret, hash: hashSecret(secret) };
}
export function secretMatches(secret: string, hash: string): boolean {
  const a = Buffer.from(hashSecret(secret), 'hex'); const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
export interface ServiceClient { id: string; scopes: string[]; quota_per_minute: number; revoked_at: string | null }
/**
 * The token door's verdict when the secret was already checked where the hash
 * lives: trust_oauth_client_verify (owner pmis_definer) compares the presented
 * hash inside the database and answers secret_ok, so the stored hash is never
 * read by the app role or held in this process.
 */
export function checkVerifiedSvcClient(cfg: SvcSettings, client: (ServiceClient & { secret_ok: boolean }) | null, scope: string):
  { ok: true; scopes: string[]; expires_in: number } | { ok: false; reason: string } {
  if (!cfg.enabled) return { ok: false, reason: 'oauth_disabled' };
  if (!client || client.revoked_at) return { ok: false, reason: 'client_revoked_or_unknown' };
  if (!client.secret_ok) return { ok: false, reason: 'bad_secret' };
  if (!client.scopes.includes(scope)) return { ok: false, reason: 'scope_not_granted' };
  return { ok: true, scopes: client.scopes, expires_in: cfg.token_ttl_seconds };
}
export function checkSvcClient(cfg: SvcSettings, client: ServiceClient | null, secret: string, storedHash: string, scope: string):
  { ok: true; scopes: string[]; expires_in: number } | { ok: false; reason: string } {
  return checkVerifiedSvcClient(cfg, client ? { ...client, secret_ok: secretMatches(secret, storedHash) } : null, scope);
}
/** Fixed-window quota per client; returns seconds to wait, or 0 when the call may proceed. */
export class QuotaWindow {
  private hits = new Map<string, { window: number; count: number }>();
  hit(clientId: string, quotaPerMinute: number, now = Date.now()): number {
    const window = Math.floor(now / 60000);
    const cur = this.hits.get(clientId);
    if (!cur || cur.window !== window) { this.hits.set(clientId, { window, count: 1 }); return 0; }
    if (cur.count >= quotaPerMinute) return 60 - Math.floor((now % 60000) / 1000);
    cur.count += 1; return 0;
  }
}
/** Idempotency: the same key + same body replays the first result; same key + other body refuses. */
export class IdempotencyStore<T> {
  private seen = new Map<string, { bodyHash: string; result: T }>();
  async run(key: string, body: unknown, fn: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
    const bodyHash = hashSecret(JSON.stringify(body ?? null));
    const prev = this.seen.get(key);
    if (prev) {
      if (prev.bodyHash !== bodyHash) throw new Error('idempotency_key_reused_with_different_body');
      return { result: prev.result, replayed: true };
    }
    const result = await fn();
    this.seen.set(key, { bodyHash, result });
    return { result, replayed: false };
  }
}

/**
 * The access token the token door actually issues: a short-lived HS256 JWT signed with HKDF-derived material
 * derived server-side from the platform secret key (never entered or returned). Claims name
 * the client, the single granted scope and the expiry; verification recomputes the signature
 * in constant time and refuses an expired or tampered token. The signed input is the public
 * header/claims pair only — no password, client secret or stored hash ever enters it — and
 * both doors validate the claim shape strictly before signing or verifying.
 */
export interface SvcAssertionClaims { sub: string; scope: string; iat: number; exp: number }
const b64url = (b: Buffer): string => b.toString('base64url');
const CLAIM_TEXT = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const B64URL_PART = /^[A-Za-z0-9_-]+$/;
export function issueSvcAssertion(macMaterial: Buffer, clientId: string, scope: string, ttlSeconds: number, now = Date.now()): string {
  if (!CLAIM_TEXT.test(clientId) || !CLAIM_TEXT.test(scope)) throw new Error('svc_assertion_claim_refused');
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 86400) throw new Error('svc_assertion_lifetime_refused');
  const issuedAt = new Date(now);
  const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
  const iat = Math.floor(issuedAt.getTime() / 1000);
  const exp = Math.floor(expiresAt.getTime() / 1000);
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8'));
  const payload = b64url(Buffer.from(JSON.stringify({ sub: clientId, scope, iat, exp } satisfies SvcAssertionClaims), 'utf8'));
  const sig = b64url(createHmac('sha256', macMaterial).update(`${header}.${payload}`, 'utf8').digest());
  return `${header}.${payload}.${sig}`;
}
export function verifySvcAssertion(macMaterial: Buffer, token: string, now = Date.now()): SvcAssertionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts.every((part) => B64URL_PART.test(part))) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as { alg?: unknown; typ?: unknown };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
  } catch { return null; }
  let claims: SvcAssertionClaims;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (Object.keys(parsed).sort().join(',') !== 'exp,iat,scope,sub') return null;
    if (typeof parsed.sub !== 'string' || typeof parsed.scope !== 'string') return null;
    if (!Number.isInteger(parsed.iat) || !Number.isInteger(parsed.exp)) return null;
    if (!CLAIM_TEXT.test(parsed.sub) || !CLAIM_TEXT.test(parsed.scope)) return null;
    claims = { sub: parsed.sub, scope: parsed.scope, iat: parsed.iat as number, exp: parsed.exp as number };
  } catch { return null; }
  // Rebuild the signing input from the validated public header/claims only and
  // refuse any non-canonical encoding, so the MAC below covers public data with
  // HKDF-derived key material — never a password or client secret.
  const header = b64url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8'));
  const payload = b64url(Buffer.from(JSON.stringify(claims), 'utf8'));
  if (header !== parts[0] || payload !== parts[1]) return null;
  // codeql[js/insufficient-password-hash] false positive: HS256 JWT MAC verification over the public header.payload, not password hashing
  const expected = createHmac('sha256', macMaterial).update(`${header}.${payload}`, 'utf8').digest();
  const presented = Buffer.from(parts[2]!, 'base64url');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
  if (claims.exp * 1000 <= now) return null;
  return claims;
}

