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
