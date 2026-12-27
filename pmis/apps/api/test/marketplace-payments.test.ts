import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  isPlaceholderSecret, mapPayPalEvent, mapStripeEvent, paymentFingerprint,
  paypalAmount, stripeCheckoutForm, validateMappings, verifyStripeSignature,
} from '../src/settings/marketplace-payments';

describe('marketplace payments (Stripe/PayPal native, package 34/41)', () => {
  it('refuses placeholder secrets and binds the fingerprint to mode + public id', () => {
    expect(isPlaceholderSecret('sk_test_REPLACE_WITH_YOUR_KEY')).toBe(true);
    expect(isPlaceholderSecret('sk_test_51H7exampleRealLookingKey123')).toBe(false);
    const a = paymentFingerprint('stripe', 'test', 'pk_test_123', true, true);
    expect(a).toBe(paymentFingerprint('stripe', 'test', 'pk_test_123', true, true));
    expect(a).not.toBe(paymentFingerprint('stripe', 'live', 'pk_test_123', true, true));
    expect(a).not.toContain('sk_');
  });
  it('verifies a Stripe webhook signature and refuses a stale or forged one', () => {
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const t = 1_700_000_000;
    const sig = createHmac('sha256', 'whsec_test').update(`${t}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_test', t + 10)).toBe(true);
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_test', t + 10_000)).toBe(false);
    expect(verifyStripeSignature(body, `t=${t},v1=${'0'.repeat(64)}`, 'whsec_test', t)).toBe(false);
  });
  it('builds a Stripe checkout form and formats PayPal amounts incl. zero-decimal', () => {
    const form = stripeCheckoutForm({ packageKey: 'pack_a', checkoutId: 'c1', priceId: 'price_1',
      successUrl: 'https://x.example/ok', cancelUrl: 'https://x.example/no' });
    expect(form).toContain('mode=payment');
    expect(form).toContain('client_reference_id=c1');
    expect(form).toContain('line_items%5B0%5D%5Bprice%5D=price_1');
    expect(paypalAmount(1234, 'USD')).toBe('12.34');
    expect(paypalAmount(500, 'JPY')).toBe('500');
  });
  it('flags mapping conflicts: duplicate package and duplicate Stripe price', () => {
    const bad = validateMappings([
      { package_key: 'pack_a', stripe_price_id: 'price_1', amount_minor: 100, currency: 'USD' },
      { package_key: 'pack_a', stripe_price_id: 'price_1', amount_minor: 0, currency: 'usd' },
    ]);
    expect(bad.length).toBeGreaterThanOrEqual(3);
    expect(validateMappings([{ package_key: 'pack_a', stripe_price_id: 'price_1', amount_minor: 100, currency: 'USD' }])).toEqual([]);
  });
  it('maps Stripe and PayPal events to paid/refunded with refs', () => {
    expect(mapStripeEvent({ id: 'evt_1', type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', client_reference_id: 'c1', payment_intent: 'pi_1', amount_total: 100, currency: 'usd', payment_status: 'paid' } } }))
      .toMatchObject({ kind: 'paid', checkoutRef: 'c1', providerRef: 'cs_1', paymentRef: 'pi_1', amountMinor: 100, currency: 'USD' });
    expect(mapPayPalEvent({ id: 'WH-1', event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: { id: 'CAP1', custom_id: 'c2', amount: { value: '12.34', currency_code: 'USD' } } }))
      .toMatchObject({ kind: 'paid', checkoutRef: 'c2', paymentRef: 'CAP1', amountMinor: 1234, currency: 'USD' });
    expect(mapPayPalEvent({ id: 'WH-2', event_type: 'PAYMENT.CAPTURE.REFUNDED',
      resource: { id: 'REF1', amount: { value: '12.34', currency_code: 'USD' } } }).kind).toBe('refunded');
  });
});
