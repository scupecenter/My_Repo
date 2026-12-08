import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { authorizeUrl, exchangeCode, fetchDiscovery, pkceChallenge, pkceVerifier, verifyIdToken, type OidcDiscovery } from '../src/auth/oidc';

// The guarded transport resolves and pins the host, then speaks https directly: stub DNS to a public address and
// https to an in-memory JWKS answer (the real jwk is handed over through globalThis once it exists below).
vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }] }));
vi.mock('node:https', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    request: (_opts: unknown, cb: (res: unknown) => void) => {
      const req = new EventEmitter() as InstanceType<typeof EventEmitter> & { end: () => void; destroy: (e: Error) => void };
      req.end = () => {
        const res = new EventEmitter() as InstanceType<typeof EventEmitter> & { statusCode: number };
        res.statusCode = 200;
        cb(res);
        queueMicrotask(() => {
          res.emit('data', Buffer.from(JSON.stringify({ keys: [(globalThis as Record<string, unknown>).__oidcJwk] })));
          res.emit('end');
        });
      };
      req.destroy = (e: Error) => { req.emit('error', e); };
      return req;
    },
  };
});

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' };
const ISS = 'https://idp.example/';
const DISC: OidcDiscovery = { issuer: ISS, authorization_endpoint: 'https://idp.example/a', token_endpoint: 'https://idp.example/t', jwks_uri: 'https://idp.example/jwks' };
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');

function token(over: Record<string, unknown>, disc = ISS): string {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1' });
  const p = b64({ iss: disc, aud: 'cid', exp: now + 300, nonce: 'n1', sub: 's1', email: 'A@Corp.Example', email_verified: true, ...over });
  const sig = createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

function stubJwks(): void {
  (globalThis as Record<string, unknown>).__oidcJwk = jwk;
}

describe('OIDC identity token', () => {
  it('accepts a verified email and reads the multi-factor claim', async () => {
    stubJwks();
    const who = await verifyIdToken(token({ amr: ['pwd', 'mfa'] }), DISC, 'cid', 'n1');
    expect(who.email).toBe('a@corp.example');
    expect(who.mfa).toBe(true);
    expect((await verifyIdToken(token({}), DISC, 'cid', 'n1')).mfa).toBe(false);
  });
  it('refuses an unverified or unstated email at a generic issuer', async () => {
    stubJwks();
    await expect(verifyIdToken(token({ email_verified: false }), DISC, 'cid', 'n1')).rejects.toThrow('email not verified');
    // P-L3: preferred_username is never a linking identifier, verified or not
    await expect(verifyIdToken(token({ email: undefined, preferred_username: 'b@corp.example' }), DISC, 'cid', 'n1')).rejects.toThrow('identity');
    await expect(verifyIdToken(token({ email: undefined, preferred_username: 'b@corp.example', email_verified: true }), DISC, 'cid', 'n1')).rejects.toThrow('identity');
    expect((await verifyIdToken(token({ preferred_username: 'b@corp.example' }), DISC, 'cid', 'n1')).email).toBe('a@corp.example');
    await expect(verifyIdToken(token({ email_verified: undefined }), DISC, 'cid', 'n1')).rejects.toThrow('email not verified');
  });
  it('refuses a missing email_verified claim for every issuer, a tenant-specific Entra issuer included (P-L2)', async () => {
    stubJwks();
    const iss = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0';
    const d = { ...DISC, issuer: iss };
    await expect(verifyIdToken(token({ email_verified: undefined, iss }), d, 'cid', 'n1')).rejects.toThrow('email not verified');
    expect((await verifyIdToken(token({ email_verified: true, iss }), d, 'cid', 'n1')).email).toBe('a@corp.example');
    const common = { ...DISC, issuer: 'https://login.microsoftonline.com/common/v2.0' };
    await expect(verifyIdToken(token({ email_verified: undefined, iss: common.issuer }), common, 'cid', 'n1')).rejects.toThrow('email not verified');
  });
  it('links by the email claim only: preferred_username is never a linking identifier (P-L3)', async () => {
    stubJwks();
    await expect(verifyIdToken(token({ email: undefined, preferred_username: 'b@corp.example' }), DISC, 'cid', 'n1')).rejects.toThrow('identity');
    expect((await verifyIdToken(token({ preferred_username: 'b@corp.example' }), DISC, 'cid', 'n1')).email).toBe('a@corp.example');
  });
  it('refuses a wrong nonce, audience or issuer', async () => {
    stubJwks();
    await expect(verifyIdToken(token({}), DISC, 'cid', 'other')).rejects.toThrow('nonce');
    await expect(verifyIdToken(token({ aud: 'x' }), DISC, 'cid', 'n1')).rejects.toThrow('aud');
    await expect(verifyIdToken(token({ iss: 'https://evil.example/' }), DISC, 'cid', 'n1')).rejects.toThrow('iss');
  });
});

describe('OIDC outbound SSRF guard', () => {
  it('refuses a non-https, private, metadata or credentialled issuer/token endpoint before any request', async () => {
    await expect(fetchDiscovery('http://idp.example')).rejects.toThrow('oidc: url not allowed');
    await expect(fetchDiscovery('https://127.0.0.1')).rejects.toThrow('oidc: host not allowed');
    await expect(fetchDiscovery('https://169.254.169.254')).rejects.toThrow('oidc: host not allowed');
    await expect(fetchDiscovery('https://user:pass@idp.example')).rejects.toThrow('oidc: url not allowed');
    await expect(fetchDiscovery('https://idp.example:8443')).rejects.toThrow('oidc: port not allowed');
    await expect(exchangeCode('https://10.0.0.5/token', 'cid', 'secret', 'code', 'https://app/cb')).rejects.toThrow('oidc: host not allowed');
  });
});

describe('PKCE', () => {
  it('derives a stable S256 challenge and puts it on the authorize URL', () => {
    const key = randomBytes(32);
    const v = pkceVerifier(key, 'state-1');
    expect(v).toBe(pkceVerifier(key, 'state-1'));
    expect(v).not.toBe(pkceVerifier(key, 'state-2'));
    expect(v.length).toBeGreaterThanOrEqual(43);
    const u = new URL(authorizeUrl(DISC, 'cid', 'https://app/cb', 'st', 'no', 'openid', undefined, pkceChallenge(v)));
    expect(u.searchParams.get('code_challenge')).toBe(pkceChallenge(v));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  });
});
