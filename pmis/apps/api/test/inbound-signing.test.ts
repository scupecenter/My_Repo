import { describe, expect, it } from 'vitest';
import { createPreLimiter, inboundFilePrecheck, INBOUND_FILE_MAX_BYTES, bodySha256, INBOUND_SKEW_SECONDS, nonceOk, signInbound, timestampFresh, verifyInbound } from '../src/integrations/inbound.signing';

/** Gap 12 (migration 4084): the pure rules of the inbound signature. */
describe('inbound signature', () => {
  const secret = 'k'.repeat(43);
  const body = '{"po":"PO-1","qty":3}';
  it('verifies the signature it made, over timestamp, nonce and the exact body', () => {
    const sig = `sha256=${signInbound(secret, '1780000000', 'nonce-0001', body)}`;
    expect(verifyInbound(secret, '1780000000', 'nonce-0001', body, sig)).toBe(true);
  });
  it('refuses a changed body, nonce, timestamp, secret, a missing or malformed header', () => {
    const sig = `sha256=${signInbound(secret, '1780000000', 'nonce-0001', body)}`;
    expect(verifyInbound(secret, '1780000000', 'nonce-0001', body + ' ', sig)).toBe(false);
    expect(verifyInbound(secret, '1780000000', 'nonce-0002', body, sig)).toBe(false);
    expect(verifyInbound(secret, '1780000001', 'nonce-0001', body, sig)).toBe(false);
    expect(verifyInbound('x'.repeat(43), '1780000000', 'nonce-0001', body, sig)).toBe(false);
    expect(verifyInbound(secret, '1780000000', 'nonce-0001', body, undefined)).toBe(false);
    expect(verifyInbound(secret, '1780000000', 'nonce-0001', body, sig.slice(7))).toBe(false);
    expect(verifyInbound(secret, '1780000000', 'nonce-0001', body, 'sha256=abc')).toBe(false);
  });
  it('accepts a timestamp inside the window only', () => {
    const now = 1_780_000_000_000;
    expect(timestampFresh('1780000000', now)).toBe(true);
    expect(timestampFresh(String(1_780_000_000 - INBOUND_SKEW_SECONDS), now)).toBe(true);
    expect(timestampFresh(String(1_780_000_000 - INBOUND_SKEW_SECONDS - 1), now)).toBe(false);
    expect(timestampFresh(String(1_780_000_000 + INBOUND_SKEW_SECONDS + 1), now)).toBe(false);
    expect(timestampFresh('abc', now)).toBe(false);
    expect(timestampFresh('1780000000.5', now)).toBe(false);
    expect(timestampFresh(undefined, now)).toBe(false);
  });
  it('takes nonces of 8 to 64 URL-safe characters and hashes a body', () => {
    expect(nonceOk('abcd1234')).toBe(true);
    expect(nonceOk('abc')).toBe(false);
    expect(nonceOk('has space 123')).toBe(false);
    expect(nonceOk(undefined)).toBe(false);
    expect(bodySha256('a')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('file push, checks before the body is read', () => {
  const now = Date.now();
  const ok = { 'content-length': '1000', 'x-workspace-key': 'k1', 'x-workspace-timestamp': String(Math.floor(now / 1000)), 'x-workspace-nonce': 'nonce-0001', 'x-inbound-request': 'push-0001', 'x-workspace-signature': 'sha256=' + 'a'.repeat(64), 'x-inbound-sha256': 'b'.repeat(64) };
  it('lets a well-formed request through and answers the rest at once', () => {
    expect(inboundFilePrecheck(ok, now)).toBeNull();
    expect(inboundFilePrecheck({ ...ok, 'content-length': String(INBOUND_FILE_MAX_BYTES + 1) }, now)).toBe(413);
    expect(inboundFilePrecheck({ ...ok, 'content-length': undefined }, now)).toBe(401);
    expect(inboundFilePrecheck({ ...ok, 'x-workspace-key': undefined }, now)).toBe(401);
    expect(inboundFilePrecheck({ ...ok, 'x-workspace-timestamp': '1000000000' }, now)).toBe(401);
    expect(inboundFilePrecheck({ ...ok, 'x-workspace-signature': 'nope' }, now)).toBe(401);
    expect(inboundFilePrecheck({ ...ok, 'x-inbound-sha256': 'zz' }, now)).toBe(401);
    expect(inboundFilePrecheck({ ...ok, 'x-inbound-request': 'short' }, now)).toBe(401);
  });
  it('counts per address per minute', () => {
    let t = 0;
    const hit = createPreLimiter(2, () => t);
    expect([hit('a'), hit('a'), hit('a'), hit('b')]).toEqual([true, true, false, true]);
    t = 61_000;
    expect(hit('a')).toBe(true);
  });
});
