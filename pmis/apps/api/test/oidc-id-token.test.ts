import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOidcAuthorizationUrl, buildOidcLogoutUrl, classifyClientSecretProbe,
  entraDiscoveryIssuerOk, entraIssuerTenant, exchangeOidcCode, newPkce,
  probeOidcClientSecret, safeRedirectAfter, verifyIdTokenWithKeys,
} from '../src/sso/oidc';

/**
 * Migration 9632 OIDC acceptance on the certified library: the id_token
 * rejection cases (jose verification), the authorization-code exchange and
 * the client-secret probe (openid-client) against a fake provider reached
 * through the pinned transport, plus the post-sign-in redirect guard shared
 * by the OIDC and SAML doors. TEST-ONLY RSA key generated when the suite
 * starts; no private key in the repository.
 */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as { kty: string; n: string; e: string }), kid: 'test-key-1' };
const ISSUER = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0';
const opts = {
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
    name: 'Person One', sid: 'sid-1', groups: ['Engineering'], ...claims,
  });
  const sig = sign ? createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url') : 'AAAA';
  return `${h}.${p}.${sig}`;
}

// The fake provider behind the pinned transport: discovery is not fetched
// here (the exchange takes validated discovery), the token endpoint and the
// JWKS are. `provider` is mutated per test to judge the secret probe.
const provider = {
  idToken: token(),
  tokenStatus: 200,
  tokenBody: null as Record<string, unknown> | null,
  lastTokenForm: '',
};
vi.mock('../src/integrations/outbound.service', () => ({
  resolveWebhookUrl: async (raw: string) => ({
    target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '203.0.113.10', family: 4 }] },
  }),
  requestPinnedHttpsBody: async (
    target: { url: URL },
    req: { method: string; body?: string },
  ) => {
    const path = target.url.pathname;
    if (path.endsWith('/keys')) {
      return { status: 200, body: Buffer.from(JSON.stringify({ keys: [{ ...jwk, use: 'sig', alg: 'RS256' }] })) };
    }
    if (path.endsWith('/token')) {
      provider.lastTokenForm = req.body ?? '';
      const body = provider.tokenBody ?? {
        access_token: 'at', token_type: 'Bearer', expires_in: 3600, id_token: provider.idToken,
      };
      return { status: provider.tokenStatus, body: Buffer.from(JSON.stringify(body)) };
    }
    return { status: 404, body: Buffer.from('{}') };
  },
}));

type Discovery = Parameters<typeof exchangeOidcCode>[0];
const discovery: Discovery = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth2/v2.0/authorize`,
  token_endpoint: `${ISSUER}/oauth2/v2.0/token`,
  jwks_uri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
  end_session_endpoint: `${ISSUER}/oauth2/v2.0/logout`,
  metadata: {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/oauth2/v2.0/authorize`,
    token_endpoint: `${ISSUER}/oauth2/v2.0/token`,
    jwks_uri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
    end_session_endpoint: `${ISSUER}/oauth2/v2.0/logout`,
    response_types_supported: ['code'],
    code_challenge_methods_supported: ['S256'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
  },
};

describe('OIDC id_token validation (9632, jose)', () => {
  it('accepts a valid RS256 token and reads sub and the verified email', async () => {
    const v = await verifyIdTokenWithKeys(token(), opts, [jwk]);
    expect(v.sub).toBe('subject-1');
    expect(v.email).toBe('person@example.ly');
    expect(v.groups).toEqual(['Engineering']);
    expect(v.sid).toBe('sid-1');
  });

  it('rejects a forged signature, alg none and an HS256 header', async () => {
    await expect(verifyIdTokenWithKeys(token({}, {}, false), opts, [jwk])).rejects.toThrow(/signature/);
    await expect(verifyIdTokenWithKeys(token({}, { alg: 'none' }), opts, [jwk])).rejects.toThrow(/RS256/);
    await expect(verifyIdTokenWithKeys(token({}, { alg: 'HS256' }), opts, [jwk])).rejects.toThrow(/RS256/);
  });

  it('rejects an unknown kid instead of verifying against another key', async () => {
    await expect(verifyIdTokenWithKeys(token({}, { kid: 'rotated-away' }), opts, [jwk]))
      .rejects.toThrow(/No signing key/);
  });

  it('rejects wrong audience, issuer, tenant and nonce', async () => {
    await expect(verifyIdTokenWithKeys(token({ aud: 'other-client' }), opts, [jwk])).rejects.toThrow(/audience/);
    await expect(verifyIdTokenWithKeys(token({ iss: 'https://evil.example.invalid' }), opts, [jwk])).rejects.toThrow(/issuer/);
    await expect(verifyIdTokenWithKeys(token({ tid: '99999999-8888-7777-6666-555555555555' }), opts, [jwk])).rejects.toThrow(/tenant/);
    await expect(verifyIdTokenWithKeys(token({ nonce: 'other-nonce' }), opts, [jwk])).rejects.toThrow(/nonce/);
  });

  it('rejects an expired token, a future nbf and a multi-audience token without azp', async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(verifyIdTokenWithKeys(token({ exp: now - 60 }), opts, [jwk])).rejects.toThrow(/expired/);
    await expect(verifyIdTokenWithKeys(token({ nbf: now + 3600 }), opts, [jwk])).rejects.toThrow(/not yet valid/);
    await expect(verifyIdTokenWithKeys(token({ aud: ['client-abc', 'other'] }), opts, [jwk])).rejects.toThrow(/authorized party/);
    expect((await verifyIdTokenWithKeys(token({ aud: ['client-abc', 'other'], azp: 'client-abc' }), opts, [jwk])).sub)
      .toBe('subject-1');
  });

  it('rejects an unverified email', async () => {
    await expect(verifyIdTokenWithKeys(token({ email_verified: false }), opts, [jwk])).rejects.toThrow(/not verified/);
  });
});

describe('OIDC authorization-code exchange (9632, openid-client)', () => {
  const exchange = (over: Record<string, unknown> = {}) => exchangeOidcCode(discovery, {
    clientId: 'client-abc', clientSecret: 'secret-xyz', code: 'code-1', state: 'state-1',
    nonce: 'nonce-1', codeVerifier: 'verifier-1',
    redirectUri: 'https://app.example.invalid/api/v1/auth/sso/oidc/callback',
    tenantId: opts.tenantId, ...over,
  } as Parameters<typeof exchangeOidcCode>[1]);

  it('redeems the code with PKCE and reads the library-verified claims', async () => {
    provider.idToken = token();
    provider.tokenStatus = 200;
    provider.tokenBody = null;
    const v = await exchange();
    expect(v.sub).toBe('subject-1');
    expect(v.email).toBe('person@example.ly');
    const form = new URLSearchParams(provider.lastTokenForm);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('code-1');
    expect(form.get('code_verifier')).toBe('verifier-1');
    expect(form.get('client_id')).toBe('client-abc');
    expect(form.get('client_secret')).toBe('secret-xyz');
  });

  it('refuses a token whose nonce or tenant does not match', async () => {
    provider.idToken = token({ nonce: 'other-nonce' });
    await expect(exchange()).rejects.toThrow();
    provider.idToken = token({ tid: '99999999-8888-7777-6666-555555555555' });
    await expect(exchange()).rejects.toThrow(/tenant/);
    provider.idToken = token({}, {}, false);
    await expect(exchange()).rejects.toThrow();
  });

  it('builds the authorization and end-session URLs through the library', async () => {
    const { verifier, challenge } = await newPkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const url = new URL(buildOidcAuthorizationUrl(discovery, {
      clientId: 'client-abc', redirectUri: 'https://app.example.invalid/cb',
      scope: 'openid profile email', state: 'state-1', nonce: 'nonce-1', codeChallenge: challenge,
    }));
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge')).toBe(challenge);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('nonce')).toBe('nonce-1');

    const logout = new URL(buildOidcLogoutUrl(discovery, 'client-abc', 'https://app.example.invalid/login'));
    expect(logout.origin + logout.pathname).toBe(`${ISSUER}/oauth2/v2.0/logout`);
    expect(logout.searchParams.get('client_id')).toBe('client-abc');
    expect(logout.searchParams.get('post_logout_redirect_uri')).toBe('https://app.example.invalid/login');
    // No configured public app URL: the relative value is omitted, never sent.
    const bare = new URL(buildOidcLogoutUrl(discovery, 'client-abc', ''));
    expect(bare.searchParams.has('post_logout_redirect_uri')).toBe(false);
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

  it('the live probe reads the provider answer through the library grant', async () => {
    provider.tokenStatus = 400;
    provider.tokenBody = { error: 'invalid_grant', error_description: 'AADSTS70000: code is not valid' };
    await expect(probeOidcClientSecret(discovery, 'client-abc', 'secret-xyz', 'https://app.example.invalid/cb'))
      .resolves.toEqual({ ok: true, code: 'secret_accepted' });
    provider.tokenStatus = 401;
    provider.tokenBody = { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' };
    await expect(probeOidcClientSecret(discovery, 'client-abc', 'wrong', 'https://app.example.invalid/cb'))
      .resolves.toEqual({ ok: false, code: 'secret_rejected' });
    provider.tokenStatus = 200;
    provider.tokenBody = null;
    provider.idToken = token();
  });
});
