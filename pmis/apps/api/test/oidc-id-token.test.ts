import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { classifyClientSecretProbe, entraDiscoveryIssuerOk, entraIssuerTenant, safeRedirectAfter, verifyIdTokenWithKeys, type IdTokenOpts } from '../src/sso/oidc';

/**
 * Migration 9632 OIDC acceptance: the id_token rejection cases, against a TEST-ONLY RSA
 * key generated when the suite starts (no private key in the repository), plus the
 * post-sign-in redirect guard shared by the OIDC and SAML doors.
 */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as { kty: string; n: string; e: string }), kid: 'test-key-1' };
const ISSUER = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0';
const opts: IdTokenOpts = {
  issuer: ISSUER, clientId: 'client-abc', tenantId: '11111111-2222-3333-4444-555555555555',
  nonce: 'nonce-1', jwksUri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
};
const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');

function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, sign = true): string {
  const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT', ...header });
  const p = b64({
    iss: ISSUER, aud: 'client-abc', exp: now + 600, iat: now, nonce: 'nonce-1',
    tid: opts.tenantId, sub: 'subject-1', email: 'person@example.ly', email_verified: true,
    name: 'Person One', ...claims,
  });
  const sig = sign ? createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url') : 'AAAA';
  return `${h}.${p}.${sig}`;
}

describe('OIDC id_token validation (9632)', () => {
  it('accepts a valid RS256 token and reads sub and the verified email', () => {
    const v = verifyIdTokenWithKeys(token(), opts, [jwk]);
    expect(v.sub).toBe('subject-1');
    expect(v.email).toBe('person@example.ly');
  });

  it('rejects a forged signature, alg none and an HS256 header', () => {
    expect(() => verifyIdTokenWithKeys(token({}, {}, false), opts, [jwk])).toThrow(/signature/);
    expect(() => verifyIdTokenWithKeys(token({}, { alg: 'none' }), opts, [jwk])).toThrow(/RS256/);
    expect(() => verifyIdTokenWithKeys(token({}, { alg: 'HS256' }), opts, [jwk])).toThrow(/RS256/);
  });

  it('rejects an unknown kid instead of verifying against another key', () => {
    expect(() => verifyIdTokenWithKeys(token({}, { kid: 'rotated-away' }), opts, [jwk]))
      .toThrow(/No signing key/);
  });

  it('rejects wrong audience, issuer, tenant and nonce', () => {
    expect(() => verifyIdTokenWithKeys(token({ aud: 'other-client' }), opts, [jwk])).toThrow(/audience/);
    expect(() => verifyIdTokenWithKeys(token({ iss: 'https://evil.example.invalid' }), opts, [jwk])).toThrow(/issuer/);
    expect(() => verifyIdTokenWithKeys(token({ tid: '99999999-8888-7777-6666-555555555555' }), opts, [jwk])).toThrow(/tenant/);
    expect(() => verifyIdTokenWithKeys(token({ nonce: 'other-nonce' }), opts, [jwk])).toThrow(/nonce/);
  });

  it('rejects an expired token, a future nbf and a multi-audience token without azp', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(() => verifyIdTokenWithKeys(token({ exp: now - 60 }), opts, [jwk])).toThrow(/expired/);
    expect(() => verifyIdTokenWithKeys(token({ nbf: now + 3600 }), opts, [jwk])).toThrow(/not yet valid/);
    expect(() => verifyIdTokenWithKeys(token({ aud: ['client-abc', 'other'] }), opts, [jwk])).toThrow(/authorized party/);
    expect(verifyIdTokenWithKeys(token({ aud: ['client-abc', 'other'], azp: 'client-abc' }), opts, [jwk]).sub)
      .toBe('subject-1');
  });

  it('rejects an unverified email', () => {
    expect(() => verifyIdTokenWithKeys(token({ email_verified: false }), opts, [jwk])).toThrow(/not verified/);
  });
});

describe('Entra tenant entry (9632)', () => {
  it('a GUID tenant needs its exact issuer; a domain tenant accepts the GUID issuer Entra returns', () => {
    expect(entraDiscoveryIssuerOk('11111111-2222-3333-4444-555555555555', ISSUER)).toBe(true);
    expect(entraDiscoveryIssuerOk('99999999-2222-3333-4444-555555555555', ISSUER)).toBe(false);
    expect(entraDiscoveryIssuerOk('contoso.onmicrosoft.com', ISSUER)).toBe(true);
    expect(entraDiscoveryIssuerOk('contoso.onmicrosoft.com', 'https://evil.example.invalid/v2.0')).toBe(false);
    expect(entraIssuerTenant(ISSUER)).toBe('11111111-2222-3333-4444-555555555555');
    expect(entraIssuerTenant('https://login.microsoftonline.com/contoso.onmicrosoft.com/v2.0')).toBe('');
  });
});

describe('post-sign-in redirect guard (9632)', () => {
  it('keeps internal paths and refuses external, protocol-relative and backslash destinations', () => {
    expect(safeRedirectAfter('/projects/1?tab=risks')).toBe('/projects/1?tab=risks');
    expect(safeRedirectAfter('/')).toBe('/');
    expect(safeRedirectAfter(undefined)).toBe('/');
    expect(safeRedirectAfter('https://evil.example.invalid')).toBe('/');
    expect(safeRedirectAfter('//evil.example.invalid')).toBe('/');
    expect(safeRedirectAfter('/\\evil.example.invalid')).toBe('/');
    expect(safeRedirectAfter('/ok path')).toBe('/');
  });
});

describe('OIDC client-secret test probe (9632)', () => {
  it('a bogus code refused after client authentication proves the stored secret', () => {
    expect(classifyClientSecretProbe(400, { error: 'invalid_grant', error_description: 'AADSTS70000: code is not valid' }))
      .toEqual({ ok: true, code: 'secret_accepted' });
    expect(classifyClientSecretProbe(400, { error: 'invalid_grant' })).toEqual({ ok: true, code: 'secret_accepted' });
  });

  it('a wrong secret is refused as invalid_client and fails the test before activation', () => {
    expect(classifyClientSecretProbe(401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' }))
      .toEqual({ ok: false, code: 'secret_rejected' });
    expect(classifyClientSecretProbe(400, { error: 'unauthorized_client' }))
      .toEqual({ ok: false, code: 'secret_rejected' });
  });

  it('a redirect URI complaint, a 5xx and an unexpected token never prove the secret', () => {
    expect(classifyClientSecretProbe(400, { error: 'invalid_request', error_description: 'redirect_uri is not registered' }))
      .toEqual({ ok: false, code: 'redirect_uri_mismatch' });
    expect(classifyClientSecretProbe(502, null)).toEqual({ ok: false, code: 'probe_unreachable' });
    expect(classifyClientSecretProbe(200, { access_token: 'x' })).toEqual({ ok: false, code: 'probe_unexpected' });
  });
});
