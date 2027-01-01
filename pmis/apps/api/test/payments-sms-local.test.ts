import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createPayPalOrder,
  createStripePaymentIntent,
  parsePaymentsSecret,
  paymentsProbe,
  verifyPayPalWebhook,
  verifyStripeWebhook,
  type PaymentsEgress,
} from "../src/integrations/framework/payments";
import { connectorTemplate } from "../src/integrations/framework/connector-templates";
import { createSmsAdapter, validateSmsConfig, validateSmsSecret } from "../src/notifications/sms.adapter";
import {
  isMetadataTarget,
  isPrivateOrLoopbackAddress,
  validateSmsLocalGateway,
  type SmsLocalGatewayConfig,
} from "../src/notifications/sms-local-gateway";

/** Rows 54 + 7 against mock HTTP only: no network, no database, no card data. */
type Call = { url: string; headers: Record<string, string>; body: string };
function mockEgress(
  handler: (call: Call) => { status: number; json: unknown },
  calls: Call[] = [],
): PaymentsEgress {
  return (url, headers, body) => {
    const call = { url, headers, body };
    calls.push(call);
    const r = handler(call);
    return Promise.resolve({
      status: r.status,
      body: Buffer.from(JSON.stringify(r.json)),
      headers: {},
    });
  };
}

const SECRET = parsePaymentsSecret(JSON.stringify({
  stripe_secret_key: "sk_test_123",
  stripe_webhook_secret: "whsec_123",
  paypal_client_id: "client-id",
  paypal_client_secret: "client-secret",
  paypal_webhook_id: "webhook-id",
}));

describe("payments template (row 54)", () => {
  it("is OFF by default with sealed secret fields and both providers off", () => {
    const tpl = connectorTemplate("payments");
    expect(tpl?.default_enabled).toBe(false);
    expect(tpl?.config_defaults).toMatchObject({ stripe_enabled: false, paypal_enabled: false });
    expect(tpl?.secret_fields).toContain("stripe_secret_key");
    expect(tpl?.secret_fields).toContain("paypal_client_secret");
    expect(tpl?.label_ar).toBeTruthy();
    expect(tpl?.label_en).toBeTruthy();
  });
});

describe("stripe payment intent", () => {
  it("posts amount/currency/reference with idempotency and no card fields", async () => {
    const calls: Call[] = [];
    const egress = mockEgress(() => ({
      status: 200,
      json: { id: "pi_1", status: "requires_payment_method", client_secret: "pi_1_secret" },
    }), calls);
    const r = await createStripePaymentIntent(SECRET, {
      provider: "stripe", amount_minor: 1250, currency: "USD", reference: "INV-1",
    }, egress);
    expect(r).toMatchObject({ provider_ref: "pi_1", client_secret: "pi_1_secret", checkout_url: null });
    expect(calls[0]!.url).toBe("https://api.stripe.com/v1/payment_intents");
    expect(calls[0]!.headers["idempotency-key"]).toBe("payments:INV-1");
    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get("amount")).toBe("1250");
    expect(form.get("metadata[reference]")).toBe("INV-1");
    expect(calls[0]!.body).not.toContain("card");
  });

  it("refuses without the entered key and never echoes it on provider refusal", async () => {
    await expect(createStripePaymentIntent({}, {
      provider: "stripe", amount_minor: 100, currency: "USD", reference: "INV-2",
    }, mockEgress(() => ({ status: 200, json: {} })))).rejects.toThrow(/not configured/);
    const egress = mockEgress(() => ({ status: 401, json: { error: { message: "bad key" } } }));
    await expect(createStripePaymentIntent(SECRET, {
      provider: "stripe", amount_minor: 100, currency: "USD", reference: "INV-3",
    }, egress)).rejects.not.toThrow(/sk_test_123/);
  });

  it("verifies the webhook HMAC over the raw body and refuses tampering/staleness", () => {
    const body = Buffer.from(JSON.stringify({
      id: "evt_1", type: "payment_intent.succeeded",
      data: { object: { id: "pi_1", status: "succeeded", metadata: { reference: "INV-1" } } },
    }));
    const t = 1_700_000_000;
    const sig = createHmac("sha256", "whsec_123").update(`${t}.`).update(body).digest("hex");
    const ok = verifyStripeWebhook("whsec_123", `t=${t},v1=${sig}`, body, t);
    expect(ok).toMatchObject({ id: "evt_1", reference: "INV-1", providerRef: "pi_1", status: "succeeded" });
    expect(verifyStripeWebhook("whsec_123", `t=${t},v1=${sig}`, Buffer.from("{}"), t)).toBeNull();
    expect(verifyStripeWebhook("whsec_123", `t=${t},v1=${sig}`, body, t + 3600)).toBeNull();
    expect(verifyStripeWebhook("", `t=${t},v1=${sig}`, body, t)).toBeNull();
  });
});

describe("paypal order + webhook", () => {
  it("grants a token then creates a CAPTURE order with the approval link", async () => {
    const calls: Call[] = [];
    const egress = mockEgress((call) => call.url.endsWith("/v1/oauth2/token")
      ? { status: 200, json: { access_token: "tok" } }
      : { status: 201, json: { id: "ORDER1", status: "CREATED", links: [{ rel: "approve", href: "https://www.paypal.com/checkoutnow?token=ORDER1" }] } },
    calls);
    const r = await createPayPalOrder(SECRET, { paypal_enabled: true, paypal_mode: "sandbox" }, {
      provider: "paypal", amount_minor: 9900, currency: "EUR", reference: "INV-9",
      return_url: "https://pmis.example/ok", cancel_url: "https://pmis.example/no",
    }, egress);
    expect(r).toMatchObject({ provider_ref: "ORDER1", checkout_url: "https://www.paypal.com/checkoutnow?token=ORDER1" });
    expect(calls[0]!.url).toBe("https://api-m.sandbox.paypal.com/v1/oauth2/token");
    expect(calls[1]!.url).toBe("https://api-m.sandbox.paypal.com/v2/checkout/orders");
    const order = JSON.parse(calls[1]!.body) as { purchase_units: { custom_id: string; amount: { value: string } }[] };
    expect(order.purchase_units[0]).toMatchObject({ custom_id: "INV-9", amount: { value: "99.00" } });
  });

  it("verifies the webhook through the PayPal verify API only", async () => {
    const event = {
      id: "WH-1", event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: { id: "CAP1", status: "COMPLETED", custom_id: "INV-9" },
    };
    const egress = mockEgress((call) => call.url.endsWith("/v1/oauth2/token")
      ? { status: 200, json: { access_token: "tok" } }
      : { status: 200, json: { verification_status: "SUCCESS" } });
    const ok = await verifyPayPalWebhook(SECRET, { paypal_enabled: true }, {
      "paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.paypal.com/cert",
      "paypal-transmission-id": "t1", "paypal-transmission-sig": "sig", "paypal-transmission-time": "2027-01-01T00:00:00Z",
    }, Buffer.from(JSON.stringify(event)), egress);
    expect(ok).toMatchObject({ id: "WH-1", reference: "INV-9", status: "succeeded" });
    const refused = mockEgress((call) => call.url.endsWith("/v1/oauth2/token")
      ? { status: 200, json: { access_token: "tok" } }
      : { status: 200, json: { verification_status: "FAILURE" } });
    expect(await verifyPayPalWebhook(SECRET, {}, {}, Buffer.from(JSON.stringify(event)), refused)).toBeNull();
  });

  it("probe proves enabled providers and refuses when both are off", async () => {
    const egress = mockEgress(() => ({ status: 200, json: { access_token: "tok" } }));
    const get = () => Promise.resolve({ status: 200, body: Buffer.from("{}"), headers: {} });
    expect(await paymentsProbe(SECRET, { stripe_enabled: true, paypal_enabled: true }, egress, get))
      .toMatchObject({ ok: true });
    expect(await paymentsProbe(SECRET, {}, egress, get)).toMatchObject({ ok: false });
  });
});

const LOCAL: SmsLocalGatewayConfig = {
  enabled: true,
  endpoint: "http://192.168.1.50:8080/sms/send",
  allowlist: [{ host: "192.168.1.50", port: 8080 }],
  auth: "bearer",
};

describe("sms local gateway (row 7)", () => {
  it("accepts only an explicit, allowlisted private endpoint", () => {
    expect(validateSmsLocalGateway(LOCAL)).toBeNull();
    expect(validateSmsLocalGateway({ ...LOCAL, enabled: false })).not.toBeNull();
    expect(validateSmsLocalGateway({ ...LOCAL, allowlist: [{ host: "192.168.1.51", port: 8080 }] })).not.toBeNull();
    expect(validateSmsLocalGateway({
      ...LOCAL, endpoint: "http://8.8.8.8:8080/sms", allowlist: [{ host: "8.8.8.8", port: 8080 }],
    })).not.toBeNull();
    expect(validateSmsLocalGateway({
      ...LOCAL, endpoint: "http://169.254.169.254/latest/meta-data/",
      allowlist: [{ host: "169.254.169.254", port: 80 }],
    })).not.toBeNull();
    expect(isMetadataTarget("metadata.google.internal")).toBe(true);
    expect(isPrivateOrLoopbackAddress("10.0.0.5")).toBe(true);
    expect(isPrivateOrLoopbackAddress("169.254.169.254")).toBe(false);
    expect(isPrivateOrLoopbackAddress("8.8.8.8")).toBe(false);
  });

  it("sends pinned to the validated address with the sealed key in the header only", async () => {
    const seen: { host: string; addresses: unknown; headers: Record<string, string>; body: string }[] = [];
    const adapter = createSmsAdapter(undefined, {
      transport: (target, init) => {
        seen.push({ host: target.host, addresses: target.addresses, headers: init.headers, body: init.body });
        return Promise.resolve({ status: 200, json: { id: "local-1" } });
      },
    });
    const cfg = {
      provider: "local_http", sender: "PMIS", templates: { default: "{title}" },
      max_attempts: 3, backoff_minutes: [1, 5, 30], local_gateway: LOCAL,
    };
    expect(validateSmsConfig(cfg)).toBeNull();
    expect(validateSmsSecret("local_http", "gateway-key-123")).toBeNull();
    const r = await adapter.send({ to: "+218910000000", text: "Hi", key: "d1" }, cfg, "gateway-key-123");
    expect(r).toMatchObject({ ok: true, id: "local-1" });
    expect(seen[0]!.host).toBe("192.168.1.50");
    expect(seen[0]!.addresses).toEqual([{ address: "192.168.1.50", family: 4 }]);
    expect(seen[0]!.headers.authorization).toBe("Bearer gateway-key-123");
    expect(seen[0]!.body).not.toContain("gateway-key-123");
  });

  it("refuses a name resolving to a public or metadata address (no SSRF widening)", async () => {
    const cfg = {
      provider: "local_http", sender: "PMIS", templates: { default: "{title}" },
      max_attempts: 3, backoff_minutes: [1], local_gateway: {
        enabled: true, endpoint: "http://gateway.lan:9000/sms",
        allowlist: [{ host: "gateway.lan", port: 9000 }], auth: "basic" as const,
      },
    };
    for (const address of ["8.8.8.8", "169.254.169.254"]) {
      let called = false;
      const adapter = createSmsAdapter(undefined, {
        resolve: () => Promise.resolve([{ address, family: 4 as const }]),
        transport: () => { called = true; return Promise.resolve({ status: 200, json: {} }); },
      });
      const r = await adapter.send({ to: "+218910000000", text: "Hi", key: "d2" }, cfg, "user:pass1234");
      expect(r).toMatchObject({ ok: false, retry: false, error: "local gateway address not allowed" });
      expect(called).toBe(false);
    }
  });
});
