import { describe, expect, it } from 'vitest';
import { authorizeUrl, hashState, newPkce, newState, tokenExpired } from '../src/integrations/framework/oauth';
import { makeVault } from '../src/integrations/framework/secret-vault';

/**
 * Generic Connect framework, negative paths (9991): PKCE/state are fresh per
 * flow, expiry is judged inside the skew window, and the vault refuses a
 * missing active key or a malformed envelope. Split from
 * integration-framework.test.ts so the pure engine carries its own file.
 */
const key = (hex: string) => Buffer.from(hex.repeat(32), 'hex');

describe('oauth negatives (9991)', () => {
  it('pkce and state are fresh per flow and the challenge is not the verifier', () => {
    const a = newPkce();
    const b = newPkce();
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.challenge).not.toBe(a.verifier);
    expect(a.challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    const s1 = newState();
    const s2 = newState();
    expect(s1.state).not.toBe(s2.state);
    expect(s1.stateHash).toBe(hashState(s1.state));
    expect(s1.stateHash).not.toContain(s1.state);
  });

  it('authorize url carries exactly the admin data; empty scopes add no scope param', () => {
    const url = new URL(authorizeUrl({
      authorizeUrl: 'https://provider.example.test/oauth/authorize',
      tokenUrl: 'https://provider.example.test/oauth/token',
      clientId: 'client-1', scopes: [], redirectUri: 'https://pmis.example.test/cb',
    }, 'state-1', 'challenge-1'));
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.has('scope')).toBe(false);
    expect(url.toString()).not.toContain('client_secret');
  });

  it('token expiry: null never expires, skew window counts as expired', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    expect(tokenExpired(null, now)).toBe(false);
    expect(tokenExpired(new Date('2026-12-18T12:00:30Z'), now)).toBe(true);
    expect(tokenExpired(new Date('2026-12-18T13:00:00Z'), now)).toBe(false);
    expect(tokenExpired(new Date('2026-12-18T11:00:00Z'), now)).toBe(true);
  });

  it('vault refuses a missing active key and malformed envelopes', () => {
    expect(() => makeVault({ activeId: 'gone', keys: new Map([['k1', key('aa')]]) }))
      .toThrow(/not configured/);
    const v = makeVault({ activeId: 'k1', keys: new Map([['k1', key('aa')]]) });
    expect(() => v.decrypt('conn', 'plain-text-secret')).toThrow(/unknown/);
    expect(() => v.decrypt('conn', 'v2:bad key!:v1:x')).toThrow(/unknown/);
    expect(() => v.decrypt('conn', 'v1:legacy-without-key')).toThrow(/unknown/);
    expect(v.needsRotation('v1:legacy')).toBe(true);
  });
});
