import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Native Stripe + PayPal for the App Marketplace (packages 34 + part of 41).
 * Pure mapping/verification only: the service owns the sealed secrets, the
 * pinned-https calls and the database doors. No SDK, no environment variable,
 * no installer step: keys are entered on the Settings screen, sealed, tested
 * live in the same save that enables them, and never returned to the screen.
 * Overlap note: carrier #4067 owns a Stripe/PayPal surface elsewhere; this
 * module is the marketplace's own checkout/licence path inside #3345 and
 * shares no table or engine with it (the one automation_event_outbox is the
 * only event bus either side may emit into).
 */
export type PaymentProvider = 'stripe' | 'paypal';
export type PaymentMode = 'test' | 'live';

export interface PaymentMapping {
  package_key: string;
  stripe_price_id?: string | null;
  amount_minor: number;
  currency: string;
}

const PLACEHOLDER = /(replace|placeholder|your[_-]?key|example|changeme|xxx+|todo)/i;
export function isPlaceholderSecret(value: string | null | undefined): boolean {
  const v = (value ?? '').trim();
  return v.length < 12 || PLACEHOLDER.test(v);
}

/** Binds provider + mode + public id + secret/webhook presence; secret values never enter. */
export function paymentFingerprint(provider: PaymentProvider, mode: PaymentMode,
  publicId: string, secretConfigured: boolean, webhookConfigured: boolean): string {
  return createHash('sha256')
    .update(`marketplace-payments|${provider}|${mode}|${publicId}|${secretConfigured ? 'secret' : 'none'}|${webhookConfigured ? 'webhook' : 'none'}`, 'utf8')
    .digest('hex').slice(0, 32);
}

/** Stripe webhook signature: t=<unix>,v1=<hmac-sha256(`${t}.${raw}`)> with a 5-minute tolerance. */
export function verifyStripeSignature(rawBody: Buffer | string, header: string | undefined,
  secret: string, nowSec: number = Math.floor(Date.now() / 1000), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = new Map(header.split(',').map((p) => {
    const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
  }));
  const t = Number(parts.get('t'));
  const v1 = parts.get('v1') ?? '';
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > toleranceSec || !/^[0-9a-f]{64}$/.test(v1)) return false;
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const got = Buffer.from(v1, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export function stripeCheckoutForm(input: { packageKey: string; checkoutId: string; priceId?: string | null;
  amountMinor?: number; currency?: string; successUrl: string; cancelUrl: string }): string {
  const f = new URLSearchParams({
    mode: 'payment', client_reference_id: input.checkoutId,
    success_url: input.successUrl, cancel_url: input.cancelUrl,
    'metadata[package_key]': input.packageKey, 'metadata[checkout_id]': input.checkoutId,
    'payment_intent_data[metadata][package_key]': input.packageKey,
    'payment_intent_data[metadata][checkout_id]': input.checkoutId,
  });
  if (input.priceId) {
    f.set('line_items[0][price]', input.priceId);
  } else {
    f.set('line_items[0][price_data][currency]', (input.currency ?? 'USD').toLowerCase());
    f.set('line_items[0][price_data][unit_amount]', String(input.amountMinor ?? 0));
    f.set('line_items[0][price_data][product_data][name]', `Marketplace package ${input.packageKey}`);
  }
  f.set('line_items[0][quantity]', '1');
  return f.toString();
}

const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
export function paypalAmount(amountMinor: number, currency: string): string {
  if (ZERO_DECIMAL.has(currency.toUpperCase())) return String(Math.trunc(amountMinor));
  return (amountMinor / 100).toFixed(2);
}
export function amountMinorOf(value: string, currency: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(n) : Math.round(n * 100);
}

export function paypalOrderBody(input: { packageKey: string; checkoutId: string; amountMinor: number;
  currency: string; returnUrl: string; cancelUrl: string }): Record<string, unknown> {
  return {
    intent: 'CAPTURE',
    purchase_units: [{
      reference_id: input.packageKey, custom_id: input.checkoutId,
      description: `Marketplace package ${input.packageKey}`.slice(0, 127),
      amount: { currency_code: input.currency.toUpperCase(), value: paypalAmount(input.amountMinor, input.currency) },
    }],
    payment_source: { paypal: { experience_context: {
      return_url: input.returnUrl, cancel_url: input.cancelUrl, user_action: 'PAY_NOW' } } },
  };
}

/** Mapping conflicts are refused at save: one package once, one Stripe price once, sane amount/currency. */
export function validateMappings(mappings: PaymentMapping[]): string[] {
  const errors: string[] = [];
  const seenPkg = new Set<string>(); const seenPrice = new Set<string>();
  for (const m of mappings) {
    if (!/^[a-z][a-z0-9_-]{1,60}$/.test(m.package_key ?? '')) errors.push(`bad package_key ${m.package_key}`);
    if (seenPkg.has(m.package_key)) errors.push(`duplicate package_key ${m.package_key}`);
    seenPkg.add(m.package_key);
    if (m.stripe_price_id) {
      if (!/^price_[A-Za-z0-9]+$/.test(m.stripe_price_id)) errors.push(`bad stripe_price_id for ${m.package_key}`);
      if (seenPrice.has(m.stripe_price_id)) errors.push(`duplicate stripe_price_id ${m.stripe_price_id}`);
      seenPrice.add(m.stripe_price_id);
    }
    if (!Number.isInteger(m.amount_minor) || m.amount_minor <= 0) errors.push(`amount_minor must be positive for ${m.package_key}`);
    if (!/^[A-Z]{3}$/.test(m.currency ?? '')) errors.push(`currency must be ISO-4217 upper-case for ${m.package_key}`);
  }
  return errors;
}

export interface MappedPaymentEvent {
  kind: 'paid' | 'refunded' | 'failed' | 'approved' | 'ignored';
  eventId: string; checkoutRef: string | null; providerRef: string | null;
  paymentRef: string | null; amountMinor: number | null; currency: string | null;
}
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ignored = (eventId: string): MappedPaymentEvent => ({
  kind: 'ignored', eventId, checkoutRef: null, providerRef: null, paymentRef: null, amountMinor: null, currency: null });

export function mapStripeEvent(event: Json): MappedPaymentEvent {
  const o: Json = event?.data?.object ?? {};
  const base = { eventId: String(event?.id ?? ''), checkoutRef: (o.client_reference_id ?? o.metadata?.checkout_id ?? null) as string | null,
    providerRef: (o.id ?? null) as string | null, paymentRef: (o.payment_intent ?? o.charge ?? null) as string | null,
    amountMinor: typeof (o.amount_total ?? o.amount_refunded ?? o.amount) === 'number' ? (o.amount_total ?? o.amount_refunded ?? o.amount) : null,
    currency: o.currency ? String(o.currency).toUpperCase() : null };
  switch (event?.type) {
    case 'checkout.session.completed':
      return { ...base, kind: o.payment_status === 'paid' ? 'paid' : 'ignored' };
    case 'checkout.session.async_payment_succeeded': return { ...base, kind: 'paid' };
    case 'checkout.session.async_payment_failed':
    case 'payment_intent.payment_failed': return { ...base, kind: 'failed' };
    case 'charge.refunded': return { ...base, kind: 'refunded', paymentRef: o.payment_intent ?? o.id ?? null };
    default: return ignored(base.eventId);
  }
}

export function mapPayPalEvent(event: Json): MappedPaymentEvent {
  const r: Json = event?.resource ?? {};
  const currency = r.amount?.currency_code ? String(r.amount.currency_code).toUpperCase() : null;
  const base = { eventId: String(event?.id ?? ''), checkoutRef: (r.custom_id ?? null) as string | null,
    providerRef: (r.id ?? null) as string | null, paymentRef: (r.id ?? null) as string | null,
    amountMinor: r.amount?.value && currency ? amountMinorOf(String(r.amount.value), currency) : null, currency };
  switch (event?.event_type) {
    case 'PAYMENT.CAPTURE.COMPLETED': return { ...base, kind: 'paid' };
    case 'PAYMENT.CAPTURE.REFUNDED':
    case 'PAYMENT.CAPTURE.REVERSED': return { ...base, kind: 'refunded' };
    case 'PAYMENT.CAPTURE.DENIED':
    case 'CHECKOUT.ORDER.VOIDED': return { ...base, kind: 'failed' };
    case 'CHECKOUT.ORDER.APPROVED': return { ...base, kind: 'approved', providerRef: r.id ?? null };
    default: return ignored(base.eventId);
  }
}
