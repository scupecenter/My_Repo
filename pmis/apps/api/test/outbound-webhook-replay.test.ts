import { describe, expect, it } from 'vitest';
import {
  OUTBOUND_REPLAY_WINDOW_SECONDS,
  verifyDelivery,
  webhookDeliveryHeaders,
} from '../src/integrations/outbound.service';

/** ARCH46-27: an outbound webhook delivery expires. Fresh timestamp+nonce per attempt, stable delivery id as the dedup key, signature over all three plus the body. */
describe('outbound webhook replay expiry', () => {
  const secret = 'test-secret';
  const body = JSON.stringify({ event: 'record_created', record_id: 'r1' });
  const now = 1_800_000_000_000;
  const h = webhookDeliveryHeaders(secret, 'delivery-1', body, now, 'nonce-0123456789abcdef');

  it('signs timestamp, nonce and delivery id, and verifies inside the window', () => {
    expect(OUTBOUND_REPLAY_WINDOW_SECONDS).toBe(300);
    expect(h['x-sham-delivery']).toBe('delivery-1');
    expect(h['x-sham-nonce']).toBe('nonce-0123456789abcdef');
    expect(h['x-sham-timestamp']).toBe('1800000000');
    expect(h['x-sham-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyDelivery(secret, h, body, now)).toBe(true);
    expect(verifyDelivery(secret, h, body, now + 299_000)).toBe(true);
  });

  it('refuses an expired or future replay', () => {
    expect(verifyDelivery(secret, h, body, now + 301_000)).toBe(false);
    expect(verifyDelivery(secret, h, body, now - 301_000)).toBe(false);
  });

  it('refuses a tampered body, a wrong secret, and swapped nonce or delivery id', () => {
    expect(verifyDelivery(secret, h, body + 'x', now)).toBe(false);
    expect(verifyDelivery('wrong', h, body, now)).toBe(false);
    expect(verifyDelivery(secret, { ...h, 'x-sham-nonce': 'nonce-other-0123456789' }, body, now)).toBe(false);
    // The dedup key is signed: a captured delivery cannot be re-labelled as a new one.
    expect(verifyDelivery(secret, { ...h, 'x-sham-delivery': 'delivery-2' }, body, now)).toBe(false);
    expect(verifyDelivery(secret, { ...h, 'x-sham-timestamp': '1800000060' }, body, now)).toBe(false);
  });

  it('a retry keeps the delivery id (dedup) and gets a fresh nonce and timestamp', () => {
    const retry = webhookDeliveryHeaders(secret, 'delivery-1', body, now + 60_000, 'nonce-fedcba9876543210');
    expect(retry['x-sham-delivery']).toBe(h['x-sham-delivery']);
    expect(retry['x-sham-nonce']).not.toBe(h['x-sham-nonce']);
    expect(verifyDelivery(secret, retry, body, now + 60_000)).toBe(true);
  });

  it('refuses malformed headers without throwing', () => {
    expect(verifyDelivery(secret, {}, body, now)).toBe(false);
    expect(verifyDelivery(secret, { ...h, 'x-sham-nonce': 'short' }, body, now)).toBe(false);
    expect(verifyDelivery(secret, { ...h, 'x-sham-signature': 'sha256=zz' }, body, now)).toBe(false);
  });
});
