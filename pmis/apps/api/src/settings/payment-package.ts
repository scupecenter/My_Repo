import { createHash } from "node:crypto";
/** Stripe/PayPal/licence/Marketplace package (tab 8, OFF by default). */
export const PAYMENT_PACKAGE = {
  key: "payment_gateway", tab: 8, tabKey: "platform",
  settingsKey: "payment.gateway", reportKey: "connector_payment_gateway",
  outbox: "automation_event_outbox", direction: "two_way",
  conflictPolicy: "manual", fieldMapping: true, defaultEnabled: false,
  labelEn: "Payments, licence & Marketplace", labelAr: "المدفوعات والترخيص والسوق",
  pagination: "cursor", retry: { maxAttempts: 5, backoff: "exponential" },
} as const;

/** Native provider paths (not admin-configurable generic paths). */
export const PAYMENT_NATIVE_PATHS = {
  stripe: {
    account: "/v1/account", checkout: "/v1/checkout/sessions",
    paymentIntent: "/v1/payment_intents", refund: "/v1/refunds",
    dispute: "/v1/disputes", balance: "/v1/balance",
  },
  paypal: {
    token: "/v1/oauth2/token", checkout: "/v2/checkout/orders",
    capture: "/v2/checkout/orders/{id}/capture", refund: "/v2/payments/captures/{id}/refund",
    dispute: "/v1/customer/disputes", balance: "/v1/reporting/balances",
  },
} as const;

/** Fingerprint binding a passing connection test to the exact config
 *  (secret hashed, never stored). Any edit changes it and invalidates. */
export function paymentConfigFingerprint(cfg: Record<string, unknown>): string {
  const secret = typeof cfg.secret === "string" ? cfg.secret : "";
  const { secret: _drop, ...rest } = cfg;
  const canonical = JSON.stringify(rest, Object.keys(rest).sort());
  return createHash("sha256")
    .update(canonical).update(":").update(createHash("sha256").update(secret).digest("hex"))
    .digest("hex").slice(0, 32);
}

export function paymentDeliveryStatus(httpStatus: number, attempt: number): "done" | "pending" | "dead" {
  if (httpStatus >= 200 && httpStatus < 300) return "done";
  const retryable = httpStatus === 0 || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
  return retryable && attempt < 5 ? "pending" : "dead";
}

/** Field mapping for settlement/dispute rows; unmapped keep their name. */
export function paymentMapRow(
  row: Record<string, unknown>, fieldMap: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[fieldMap[k] ?? k] = v;
  return out;
}

/** Marketplace split (OFF by default): the platform keeps fee_bps of each
 * checkout and the remainder settles to the seller's connected account
 * (Stripe Connect destination charge / PayPal payee + platform fee). */
export interface MarketplaceConfig {
  enabled: boolean; seller_id: string; fee_bps: number;
}
export const MARKETPLACE_OFF: MarketplaceConfig = { enabled: false, seller_id: '', fee_bps: 0 };
export const MARKETPLACE_LABEL = {
  en: 'Marketplace split (off by default)', ar: 'تقسيم السوق (مغلق افتراضيًا)',
} as const;
export function marketplaceProblem(cfg: MarketplaceConfig, provider: string): string | null {
  if (!cfg.enabled) return null;
  if (provider === 'generic') return 'Marketplace split needs Stripe Connect or PayPal; the generic gateway has no seller account.';
  if (!cfg.seller_id.trim()) return 'Marketplace is on but no seller account id is entered (Stripe acct_… or PayPal merchant id).';
  if (provider === 'stripe' && !/^acct_[A-Za-z0-9]+$/.test(cfg.seller_id.trim()))
    return 'The Stripe marketplace seller must be a connected account id (acct_…).';
  if (!Number.isInteger(cfg.fee_bps) || cfg.fee_bps < 0 || cfg.fee_bps > 10000)
    return 'The marketplace platform fee must be 0–10000 basis points.';
  return null;
}
export function marketplaceSplit(amountMinor: number, cfg: MarketplaceConfig):
  { platform_fee_minor: number; seller_minor: number } {
  const fee = cfg.enabled ? Math.floor((amountMinor * cfg.fee_bps) / 10000) : 0;
  return { platform_fee_minor: fee, seller_minor: amountMinor - fee };
}
/** Stripe Checkout destination-charge fields for a marketplace sale. */
export function marketplaceStripeFields(amountMinor: number, cfg: MarketplaceConfig): Record<string, string> {
  if (!cfg.enabled) return {};
  const { platform_fee_minor } = marketplaceSplit(amountMinor, cfg);
  return {
    'payment_intent_data[transfer_data][destination]': cfg.seller_id.trim(),
    'payment_intent_data[application_fee_amount]': String(platform_fee_minor),
    'metadata[marketplace_seller]': cfg.seller_id.trim(),
    'payment_intent_data[metadata][marketplace_seller]': cfg.seller_id.trim(),
  };
}
/** PayPal purchase-unit fields: payee is the seller, platform fee is ours. */
export function marketplacePaypalUnit(amountMinor: number, currency: string,
  cfg: MarketplaceConfig, amount: (minor: number, currency: string) => string): Record<string, unknown> {
  if (!cfg.enabled) return {};
  const { platform_fee_minor } = marketplaceSplit(amountMinor, cfg);
  return {
    payee: { merchant_id: cfg.seller_id.trim() },
    payment_instruction: { disbursement_mode: 'INSTANT',
      platform_fees: [{ amount: { currency_code: currency, value: amount(platform_fee_minor, currency) } }] },
  };
}
