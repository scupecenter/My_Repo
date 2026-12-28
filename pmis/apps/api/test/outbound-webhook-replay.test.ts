import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { buildCustomRequest, type CustomChannelDefinition } from '../src/notifications/custom-channel';

/** ARCH46-27 completion: the custom-channel HMAC expires too. The outbound webhook
 *  headers are signed in outbound.service (x-workspace-*; spec docs/spec/outbound-webhook-replay.md)
 *  and the inbound provider webhook check is covered end to end in external-integrations.test.ts. */
describe('custom channel replay expiry', () => {
  const secret = 'test-secret';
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

});
