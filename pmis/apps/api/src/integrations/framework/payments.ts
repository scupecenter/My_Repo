/**
 * Payments connector adapter (row 54): Stripe and PayPal on the generic
 * Connect framework. The connection (`payments`) is OFF by default; the
 * admin enters the provider credentials in Settings, where they are stored
 * as one sealed secret envelope (never returned), and enables the
 * connection only after the smoke gate. No card data ever touches this
 * system: Stripe creates a PaymentIntent the payer confirms with Stripe,
 * PayPal creates an order the payer approves on PayPal.
 *
 * Outbound calls go through the pinned-https egress door to the fixed
 * provider hosts only. Webhooks are verified before anything is recorded:
 * Stripe by its HMAC signature over the raw body, PayPal by its
 * verify-webhook-signature API with the transmission headers.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { egressPost } from "../egress";

export type PaymentsProvider = "stripe" | "paypal";

/** The sealed secret envelope entered in Settings (JSON, write-only). */
export interface PaymentsSecret {
  stripe_secret_key?: string;
  stripe_webhook_secret?: string;
  paypal_client_id?: string;
  paypal_client_secret?: string;
  paypal_webhook_id?: string;
}

export interface PaymentsConfig {
  stripe_enabled?: boolean;
  paypal_enabled?: boolean;
  /** PayPal environment: sandbox or live (default live). */
  paypal_mode?: "sandbox" | "live";
  default_currency?: string;
}

export interface CheckoutInput {
  provider: PaymentsProvider;
  /** Amount in the currency's minor unit (cents); integer, > 0. */
  amount_minor: number;
  currency: string;
  /** The system's own reference for this payment (idempotency + webhook match). */
  reference: string;
  description?: string;
  return_url?: string;
  cancel_url?: string;
}

export interface CheckoutResult {
  provider: PaymentsProvider;
  provider_ref: string;
  status: string;
  /** Stripe: the client secret the payer's browser confirms with Stripe. PayPal: null. */
  client_secret: string | null;
  /** PayPal: the approval link. Stripe: null. */
  checkout_url: string | null;
}

export type PaymentsEgress = typeof egressPost;

const MAX_REPLY = 256 * 1024;

export function parsePaymentsSecret(raw: string | null): PaymentsSecret {
  if (!raw) return {};
  try {
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    const out: PaymentsSecret = {};
    for (const k of [
      "stripe_secret_key",
      "stripe_webhook_secret",
      "paypal_client_id",
      "paypal_client_secret",
      "paypal_webhook_id",
    ] as const) {
      const v = (j as Record<string, unknown>)[k];
      if (typeof v === "string" && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function parseJson(body: Buffer): Record<string, unknown> {
  try {
    const j = JSON.parse(body.toString("utf8")) as unknown;
    return j && typeof j === "object" ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** One signature-verified webhook event, normalized for the record door. */
export interface PaymentsWebhookEvent {
  id: string;
  type: string;
  reference: string | null;
  providerRef: string | null;
  status: string;
  /** Event amount in minor units, for exact match against the checkout. */
  amountMinor: number | null;
  currency: string | null;
}

const minorOf = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;

/** PayPal decimal value ("99.00") to minor units; null when unparseable. */
function paypalMinor(amount: Record<string, unknown> | undefined): number | null {
  const value = str(amount?.value);
  if (!value || !/^[0-9]+(\.[0-9]{1,2})?$/.test(value)) return null;
  const minor = Math.round(Number(value) * 100);
  return minor > 0 ? minor : null;
}

/** Stripe PaymentIntent: amount/currency/reference only, no card data. */
export async function createStripePaymentIntent(
  secret: PaymentsSecret,
  input: CheckoutInput,
  egress: PaymentsEgress = egressPost,
): Promise<CheckoutResult> {
  if (!secret.stripe_secret_key) throw new Error("Stripe is not configured: enter the secret key in Settings first.");
  const form = new URLSearchParams({
    amount: String(input.amount_minor),
    currency: input.currency.toLowerCase(),
    "automatic_payment_methods[enabled]": "true",
    "metadata[reference]": input.reference,
    ...(input.description ? { description: input.description } : {}),
  });
  const r = await egress(
    "https://api.stripe.com/v1/payment_intents",
    {
      authorization: `Bearer ${secret.stripe_secret_key}`,
      "content-type": "application/x-www-form-urlencoded",
      "idempotency-key": `payments:${input.reference}`,
    },
    form.toString(),
    { maxResponseBytes: MAX_REPLY, timeoutMs: 20_000 },
  );
  const j = parseJson(r.body);
  if (r.status < 200 || r.status >= 300 || !str(j.id)) {
    throw new Error(`Stripe refused the payment intent (${r.status}). Check the entered key and currency.`);
  }
  return {
    provider: "stripe",
    provider_ref: str(j.id)!,
    status: str(j.status) ?? "requires_payment_method",
    client_secret: str(j.client_secret),
    checkout_url: null,
  };
}

function paypalBase(cfg: PaymentsConfig): string {
  return cfg.paypal_mode === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
}

async function paypalAccessToken(
  secret: PaymentsSecret,
  cfg: PaymentsConfig,
  egress: PaymentsEgress,
): Promise<string> {
  if (!secret.paypal_client_id || !secret.paypal_client_secret) {
    throw new Error("PayPal is not configured: enter the client id and secret in Settings first.");
  }
  const basic = Buffer.from(`${secret.paypal_client_id}:${secret.paypal_client_secret}`, "utf8").toString("base64");
  const r = await egress(
    `${paypalBase(cfg)}/v1/oauth2/token`,
    { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
    "grant_type=client_credentials",
    { maxResponseBytes: MAX_REPLY, timeoutMs: 20_000 },
  );
  const token = str(parseJson(r.body).access_token);
  if (r.status < 200 || r.status >= 300 || !token) {
    throw new Error(`PayPal refused the credentials (${r.status}). Check the entered client id and secret.`);
  }
  return token;
}

/** PayPal order (intent CAPTURE): the payer approves on PayPal; no card data here. */
export async function createPayPalOrder(
  secret: PaymentsSecret,
  cfg: PaymentsConfig,
  input: CheckoutInput,
  egress: PaymentsEgress = egressPost,
): Promise<CheckoutResult> {
  const token = await paypalAccessToken(secret, cfg, egress);
  const value = (input.amount_minor / 100).toFixed(2);
  const r = await egress(
    `${paypalBase(cfg)}/v2/checkout/orders`,
    {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "paypal-request-id": `payments:${input.reference}`,
    },
    JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          custom_id: input.reference,
          ...(input.description ? { description: input.description } : {}),
          amount: { currency_code: input.currency.toUpperCase(), value },
        },
      ],
      ...(input.return_url || input.cancel_url
        ? {
            application_context: {
              ...(input.return_url ? { return_url: input.return_url } : {}),
              ...(input.cancel_url ? { cancel_url: input.cancel_url } : {}),
              user_action: "PAY_NOW",
            },
          }
        : {}),
    }),
    { maxResponseBytes: MAX_REPLY, timeoutMs: 20_000 },
  );
  const j = parseJson(r.body);
  if (r.status < 200 || r.status >= 300 || !str(j.id)) {
    throw new Error(`PayPal refused the order (${r.status}). Check the entered credentials and currency.`);
  }
  const links = Array.isArray(j.links) ? (j.links as Record<string, unknown>[]) : [];
  const approve = links.find((l) => l.rel === "approve" || l.rel === "payer-action");
  return {
    provider: "paypal",
    provider_ref: str(j.id)!,
    status: str(j.status) ?? "CREATED",
    client_secret: null,
    checkout_url: approve ? str(approve.href) : null,
  };
}

/**
 * Stripe webhook signature: `t=<unix>,v1=<hmac hex>` over `<t>.<raw body>`,
 * constant-time compare, 5-minute tolerance. Returns the event or null.
 */
export function verifyStripeWebhook(
  webhookSecret: string,
  signatureHeader: string,
  rawBody: Buffer,
  nowSeconds = Math.floor(Date.now() / 1000),
): PaymentsWebhookEvent | null {
  if (!webhookSecret || !signatureHeader) return null;
  const parts = new Map<string, string>();
  for (const piece of signatureHeader.split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts.set(piece.slice(0, i).trim(), piece.slice(i + 1).trim());
  }
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !v1 || !/^[0-9]+$/.test(t)) return null;
  if (Math.abs(nowSeconds - Number(t)) > 300) return null;
  const expected = createHmac("sha256", webhookSecret).update(`${t}.`).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(v1, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const j = parseJson(rawBody);
  const obj = ((j.data as Record<string, unknown> | undefined)?.object ?? {}) as Record<string, unknown>;
  const metadata = (obj.metadata ?? {}) as Record<string, unknown>;
  const type = str(j.type) ?? "";
  const status =
    type === "payment_intent.succeeded" ? "succeeded"
    : type === "payment_intent.payment_failed" ? "failed"
    : type === "payment_intent.canceled" ? "canceled"
    : (str(obj.status) ?? "recorded");
  return {
    id: str(j.id) ?? "",
    type,
    reference: str(metadata.reference),
    providerRef: str(obj.id),
    status,
    amountMinor: minorOf(obj.amount_received) ?? minorOf(obj.amount),
    currency: str(obj.currency)?.toUpperCase() ?? null,
  };
}

/**
 * PayPal webhook verification through PayPal's own verify API with the
 * transmission headers and the entered webhook id. Returns the event or
 * null when PayPal does not confirm the signature.
 */
export async function verifyPayPalWebhook(
  secret: PaymentsSecret,
  cfg: PaymentsConfig,
  headers: Record<string, string>,
  rawBody: Buffer,
  egress: PaymentsEgress = egressPost,
): Promise<PaymentsWebhookEvent | null> {
  if (!secret.paypal_webhook_id) return null;
  const event = parseJson(rawBody);
  if (!str(event.id)) return null;
  const token = await paypalAccessToken(secret, cfg, egress);
  const r = await egress(
    `${paypalBase(cfg)}/v1/notifications/verify-webhook-signature`,
    { authorization: `Bearer ${token}`, "content-type": "application/json" },
    JSON.stringify({
      auth_algo: headers["paypal-auth-algo"] ?? "",
      cert_url: headers["paypal-cert-url"] ?? "",
      transmission_id: headers["paypal-transmission-id"] ?? "",
      transmission_sig: headers["paypal-transmission-sig"] ?? "",
      transmission_time: headers["paypal-transmission-time"] ?? "",
      webhook_id: secret.paypal_webhook_id,
      webhook_event: event,
    }),
    { maxResponseBytes: MAX_REPLY, timeoutMs: 20_000 },
  );
  if (r.status < 200 || r.status >= 300) return null;
  if (str(parseJson(r.body).verification_status) !== "SUCCESS") return null;
  const resource = (event.resource ?? {}) as Record<string, unknown>;
  const units = Array.isArray(resource.purchase_units)
    ? (resource.purchase_units as Record<string, unknown>[])
    : [];
  const type = str(event.event_type) ?? "";
  // R1: an approved order is not paid; only a completed capture (or a
  // completed order) is succeeded.
  const status =
    type === "PAYMENT.CAPTURE.COMPLETED" || type === "CHECKOUT.ORDER.COMPLETED" ? "succeeded"
    : type === "CHECKOUT.ORDER.APPROVED" ? "approved"
    : type === "PAYMENT.CAPTURE.DENIED" || type === "PAYMENT.CAPTURE.DECLINED" ? "failed"
    : (str(resource.status)?.toLowerCase() ?? "recorded");
  const unitAmount = units.length
    ? (units[0]!.amount as Record<string, unknown> | undefined) : undefined;
  const captureAmount = resource.amount as Record<string, unknown> | undefined;
  return {
    id: str(event.id)!,
    type,
    reference: units.length ? str(units[0]!.custom_id) : str(resource.custom_id),
    providerRef: str(resource.id),
    status,
    amountMinor: paypalMinor(captureAmount) ?? paypalMinor(unitAmount),
    currency: (str(captureAmount?.currency_code) ?? str(unitAmount?.currency_code))
      ?.toUpperCase() ?? null,
  };
}

export type PaymentsEgressGet = (
  url: string,
  headers: Record<string, string>,
  opts: { timeoutMs?: number; maxResponseBytes: number },
) => Promise<{ status: number; body: Buffer; headers: Record<string, string> }>;

/**
 * Connection test probe: proves each enabled provider's entered credential
 * against the provider itself (Stripe balance read, PayPal token grant).
 * Creates nothing and charges nothing.
 */
export async function paymentsProbe(
  secret: PaymentsSecret,
  cfg: PaymentsConfig,
  egress: PaymentsEgress = egressPost,
  egressGet?: PaymentsEgressGet,
): Promise<{ ok: boolean; detail: string }> {
  const checks: string[] = [];
  if (cfg.stripe_enabled) {
    if (!secret.stripe_secret_key || !secret.stripe_webhook_secret) {
      return { ok: false, detail: "Stripe needs the secret key and webhook secret in the sealed envelope." };
    }
    if (!egressGet) return { ok: false, detail: "Stripe probe is not available." };
    const r = await egressGet(
      "https://api.stripe.com/v1/balance",
      { authorization: `Bearer ${secret.stripe_secret_key}` },
      { maxResponseBytes: MAX_REPLY, timeoutMs: 20_000 },
    );
    if (r.status < 200 || r.status >= 300) return { ok: false, detail: `Stripe refused the entered key (${r.status}).` };
    checks.push("stripe");
  }
  if (cfg.paypal_enabled) {
    if (!secret.paypal_webhook_id) {
      return { ok: false, detail: "PayPal needs the webhook id in the sealed envelope." };
    }
    await paypalAccessToken(secret, cfg, egress);
    checks.push("paypal");
  }
  if (checks.length === 0) return { ok: false, detail: "Enable Stripe or PayPal in the payments settings first." };
  return { ok: true, detail: `Payments credentials accepted by: ${checks.join(", ")}.` };
}
