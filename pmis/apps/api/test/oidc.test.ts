import { generateKeyPairSync, createSign, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeUrl, pkceChallenge, pkceVerifier, verifyIdToken, type OidcDiscovery } from '../src/auth/oidc';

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

afterEach(() => vi.unstubAllGlobals());
function stubJwks(): void {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ keys: [jwk] }) })));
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
    await expect(verifyIdToken(token({ email_verified: undefined }), DISC, 'cid', 'n1')).rejects.toThrow('email not verified');
  });
  it('accepts a missing claim only for a tenant-specific Entra issuer', async () => {
    stubJwks();
    const iss = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0';
    const d = { ...DISC, issuer: iss };
    expect((await verifyIdToken(token({ email_verified: undefined, iss }), d, 'cid', 'n1')).email).toBe('a@corp.example');
    const common = { ...DISC, issuer: 'https://login.microsoftonline.com/common/v2.0' };
    await expect(verifyIdToken(token({ email_verified: undefined, iss: common.issuer }), common, 'cid', 'n1')).rejects.toThrow('email not verified');
  });
  it('refuses a wrong nonce, audience or issuer', async () => {
    stubJwks();
    await expect(verifyIdToken(token({}), DISC, 'cid', 'other')).rejects.toThrow('nonce');
    await expect(verifyIdToken(token({ aud: 'x' }), DISC, 'cid', 'n1')).rejects.toThrow('aud');
    await expect(verifyIdToken(token({ iss: 'https://evil.example/' }), DISC, 'cid', 'n1')).rejects.toThrow('iss');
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
