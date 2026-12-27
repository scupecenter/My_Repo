import { describe, expect, it } from 'vitest';
import { disputeRequest, disputeStateOf, normaliseDisputePage } from '../src/settings/payment-disputes';

describe('payment disputes (package 41)', () => {
  it('maps Stripe and PayPal dispute states', () => {
    expect(disputeStateOf('stripe', { type: 'charge.dispute.created', status: 'needs_response' })).toBe('open');
    expect(disputeStateOf('stripe', { type: 'charge.dispute.closed', status: 'won' })).toBe('won');
    expect(disputeStateOf('stripe', { type: 'charge.dispute.closed', status: 'lost' })).toBe('lost');
    expect(disputeStateOf('paypal', { status: 'UNDER_REVIEW' })).toBe('under_review');
    expect(disputeStateOf('paypal', { status: 'RESOLVED' })).toBe('closed');
  });
  it('normalises paginated dispute pages without a 100 cap', () => {
    const stripe = normaliseDisputePage('stripe', { has_more: true, data: [
      { id: 'dp_1', status: 'needs_response', amount: 1500, currency: 'usd', reason: 'fraudulent', charge: 'ch_1', created: 1 },
    ] });
    expect(stripe.items[0]).toMatchObject({ id: 'dp_1', state: 'open', amount_minor: 1500, currency: 'USD', charge_ref: 'ch_1' });
    expect(stripe.next_cursor).toBe('dp_1');
    const paypal = normaliseDisputePage('paypal', {
      items: [{ dispute_id: 'PP-1', status: 'OPEN', reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED',
        dispute_amount: { value: '15.00', currency_code: 'USD' },
        disputed_transactions: [{ seller_transaction_id: 'CAP1' }] }],
      links: [{ rel: 'next', href: 'https://api-m.paypal.com/v1/customer/disputes?next_page_token=tok2' }],
    });
    expect(paypal.items[0]).toMatchObject({ id: 'PP-1', amount_minor: 1500, charge_ref: 'CAP1' });
    expect(paypal.next_cursor).toBe('tok2');
  });
  it('builds accept and evidence requests per provider', () => {
    expect(disputeRequest('stripe', 'accept', 'dp_1', '').path).toBe('/v1/disputes/dp_1/close');
    expect(disputeRequest('stripe', 'evidence', 'dp_1', 'proof').path).toBe('/v1/disputes/dp_1');
    expect(disputeRequest('paypal', 'accept', 'PP-1', '').path).toBe('/v1/customer/disputes/PP-1/accept-claim');
    expect(disputeRequest('paypal', 'evidence', 'PP-1', 'proof').path).toBe('/v1/customer/disputes/PP-1/provide-evidence');
    expect(() => disputeRequest('generic', 'accept', 'x', '')).toThrow();
  });
});

import { PAYMENT_PACKAGE, PAYMENT_NATIVE_PATHS, paymentConfigFingerprint, paymentDeliveryStatus } from "../src/settings/payment-package";
describe("payment package audit completion", () => {
  it("OFF, one outbox, native stripe/paypal paths", () => {
    expect(PAYMENT_PACKAGE.defaultEnabled).toBe(false);
    expect(PAYMENT_PACKAGE.outbox).toBe("automation_event_outbox");
    expect(PAYMENT_NATIVE_PATHS.stripe.checkout).toBe("/v1/checkout/sessions");
    expect(PAYMENT_NATIVE_PATHS.paypal.checkout).toBe("/v2/checkout/orders");
  });
  it("fingerprint binds config+secret and DLQ status", () => {
    const a = paymentConfigFingerprint({ provider: "stripe", secret: "s1" });
    expect(a).not.toBe(paymentConfigFingerprint({ provider: "stripe", secret: "s2" }));
    expect(a).not.toContain("s1");
    expect(paymentDeliveryStatus(429, 1)).toBe("pending");
    expect(paymentDeliveryStatus(402, 1)).toBe("dead");
  });
});
