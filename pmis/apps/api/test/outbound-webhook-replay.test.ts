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

import { createHmac } from 'node:crypto';
import { buildCustomRequest, type CustomChannelDefinition } from '../src/notifications/custom-channel';
import { verifyProviderWebhook } from '../src/integrations/external-integrations.service';

/** ARCH46-27 completion: the custom-channel HMAC and the inbound provider webhooks expire too. */
describe('custom channel and provider webhook replay expiry', () => {
  const secret = 'test-secret';
  const now = 1_800_000_000_000;
  const def = {
    key: 'custom_x', label_en: 'X', label_ar: 'X', enabled: true, endpoint: 'https://example.invalid/hook',
    method: 'POST', auth: 'hmac_sha256', sender: '', payload_template: '{"text":"{text}","ref":"{key}"}',
    templates: {}, events: ['record_created'], max_text: 100, max_attempts: 3, backoff_minutes: [1],
  } as unknown as CustomChannelDefinition;

  it('custom channel signs timestamp, fresh nonce and stable delivery key', () => {
    const a = buildCustomRequest(def, { to: 'x', text: 'hi', key: 'd-1' }, secret, 1800000000, 'nonce-0123456789abcdef');
    expect(a.headers['x-timestamp']).toBe('1800000000');
    expect(a.headers['x-nonce']).toBe('nonce-0123456789abcdef');
    expect(a.headers['x-delivery']).toBe('d-1');
    const want = createHmac('sha256', secret).update(`1800000000.nonce-0123456789abcdef.d-1.${a.body}`).digest('hex');
    expect(a.headers['x-signature']).toBe(`sha256=${want}`);
    const retry = buildCustomRequest(def, { to: 'x', text: 'hi', key: 'd-1' }, secret, 1800000060, 'nonce-fedcba9876543210');
    expect(retry.headers['x-delivery']).toBe('d-1');
    expect(retry.headers['x-nonce']).not.toBe(a.headers['x-nonce']);
    expect(retry.headers['x-signature']).not.toBe(a.headers['x-signature']);
  });

  it('provider webhook: fresh signature verifies inside the window and expires outside it', () => {
    const body = Buffer.from('{"external_id":"e1","status":"completed"}');
    const ts = '1800000000'; const nonce = 'nonce-0123456789abcdef';
    const sig = 'sha256=' + createHmac('sha256', secret).update(`${ts}.${nonce}.`).update(body).digest('hex');
    expect(verifyProviderWebhook(secret, body, sig, { timestamp: ts, nonce }, true, 300, now)).toBe(true);
    expect(verifyProviderWebhook(secret, body, sig, { timestamp: ts, nonce }, true, 300, now + 301_000)).toBe(false);
    expect(verifyProviderWebhook(secret, body, sig, { timestamp: ts, nonce }, true, 300, now - 301_000)).toBe(false);
    // swapped nonce / tampered body / wrong secret all refuse
    expect(verifyProviderWebhook(secret, body, sig, { timestamp: ts, nonce: 'nonce-other-0123456789' }, true, 300, now)).toBe(false);
    expect(verifyProviderWebhook(secret, Buffer.from('{}'), sig, { timestamp: ts, nonce }, true, 300, now)).toBe(false);
    expect(verifyProviderWebhook('wrong', body, sig, { timestamp: ts, nonce }, true, 300, now)).toBe(false);
  });

  it('provider webhook: require-fresh refuses a legacy body-only signature; legacy stays only when not required', () => {
    const body = Buffer.from('{"external_id":"e1"}');
    const legacy = createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyProviderWebhook(secret, body, legacy, {}, true, 300, now)).toBe(false);
    expect(verifyProviderWebhook(secret, body, legacy, {}, false, 300, now)).toBe(true);
    // a fresh header present but a legacy signature: refused, never downgraded
    expect(verifyProviderWebhook(secret, body, legacy, { timestamp: '1800000000', nonce: 'nonce-0123456789abcdef' }, false, 300, now)).toBe(false);
    expect(verifyProviderWebhook(secret, body, 'sha256=zz', {}, false, 300, now)).toBe(false);
    expect(verifyProviderWebhook(secret, body, undefined, {}, false, 300, now)).toBe(false);
  });
});
