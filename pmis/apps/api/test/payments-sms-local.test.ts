import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
      data: { object: { id: "pi_1", status: "succeeded", amount_received: 1250, currency: "usd",
        metadata: { reference: "INV-1" } } },
    }));
    const t = 1_700_000_000;
    const sig = createHmac("sha256", "whsec_123").update(`${t}.`).update(body).digest("hex");
    const ok = verifyStripeWebhook("whsec_123", `t=${t},v1=${sig}`, body, t);
    expect(ok).toMatchObject({ id: "evt_1", reference: "INV-1", providerRef: "pi_1",
      status: "succeeded", amountMinor: 1250, currency: "USD" });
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
      resource: { id: "CAP1", status: "COMPLETED", custom_id: "INV-9",
        amount: { value: "99.00", currency_code: "EUR" } },
    };
    const egress = mockEgress((call) => call.url.endsWith("/v1/oauth2/token")
      ? { status: 200, json: { access_token: "tok" } }
      : { status: 200, json: { verification_status: "SUCCESS" } });
    const ok = await verifyPayPalWebhook(SECRET, { paypal_enabled: true }, {
      "paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.paypal.com/cert",
      "paypal-transmission-id": "t1", "paypal-transmission-sig": "sig", "paypal-transmission-time": "2027-01-01T00:00:00Z",
    }, Buffer.from(JSON.stringify(event)), egress);
    expect(ok).toMatchObject({ id: "WH-1", reference: "INV-9", status: "succeeded",
      amountMinor: 9900, currency: "EUR" });
    // R1: CHECKOUT.ORDER.APPROVED is approved, never succeeded before capture.
    const approvedEvent = {
      id: "WH-2", event_type: "CHECKOUT.ORDER.APPROVED",
      resource: { id: "ORDER1", status: "APPROVED", purchase_units: [
        { custom_id: "INV-9", amount: { value: "99.00", currency_code: "EUR" } }] },
    };
    const approved = await verifyPayPalWebhook(SECRET, { paypal_enabled: true }, {
      "paypal-auth-algo": "SHA256withRSA", "paypal-cert-url": "https://api.paypal.com/cert",
      "paypal-transmission-id": "t2", "paypal-transmission-sig": "sig",
      "paypal-transmission-time": "2027-01-01T00:00:00Z",
    }, Buffer.from(JSON.stringify(approvedEvent)), egress);
    expect(approved).toMatchObject({ id: "WH-2", reference: "INV-9", status: "approved",
      amountMinor: 9900, currency: "EUR" });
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

describe("payments checkout amount derivation (SEC-VIDEO14-P4)", () => {
  it("no client-amount fallback, Paid refused, admin.settings before the provider", () => {
    const root = join(__dirname, "..", "..", "..");
    const svc = readFileSync(join(root,
      "apps/api/src/integrations/framework/integration-framework.service.ts"), "utf8");
    const checkout = svc.slice(svc.indexOf("async paymentsCheckout"), svc.indexOf("async paymentsWebhook"));
    // The stamp is the only amount source, capped at the claimed amount.
    expect(checkout).toContain("least((r.data ->> 'server_payable_amount')::numeric");
    expect(checkout).toContain("payment_guard_status' IN ('ok', 'exception')");
    expect(checkout).not.toMatch(/WHEN r\.data ->> 'amount'.*THEN \(r\.data ->> 'amount'\)::numeric END/);
    expect(checkout).not.toContain("coalesce(nullif(r.data ->> 'server_payable_currency'");
    // Already Paid (or Cancelled/Disputed) invoices are never re-paid.
    expect(checkout).toContain("['Paid', 'Cancelled', 'Disputed']");
    // admin.settings is checked before any provider call.
    expect(checkout).not.toContain("calc_require_admin");
    expect(checkout.indexOf("payments_checkout_guard()"))
      .toBeLessThan(checkout.indexOf("createStripePaymentIntent"));
    expect(checkout.indexOf("payments_checkout_guard()"))
      .toBeLessThan(checkout.indexOf("createPayPalOrder"));
  });
});

describe("payments definer policies carry an explicit row scope, never unconditional", () => {
  it("migration and mirror are byte-identical; creator-or-ext_verify scope in USING and WITH CHECK", () => {
    const root = join(__dirname, "..", "..", "..");
    const mig = readFileSync(join(root,
      "apps/api/prisma/migrations/202701011413_connectors69_payments_sms_local/migration.sql"), "utf8");
    const mirror = readFileSync(join(root,
      "db/sql/202701011413_connectors69_payments_sms_local.sql"), "utf8");
    expect(mirror).toBe(mig);
    expect(mig).not.toMatch(/USING \(true\)|WITH CHECK \(true\)/);
    for (const t of ["payment_transactions", "payment_webhook_events"]) {
      expect(mig).toContain(`CREATE POLICY ${t}_definer ON public.${t} TO sham_definer`);
    }
    // Transactions: creator actor or the ext_verify job, in USING + WITH CHECK.
    expect(mig.match(/created_by = public\.app_ctx_user\(\)/g)).toHaveLength(2);
    // Both tables (USING + WITH CHECK = 4) plus the webhook door guard = 5:
    // the one named job only, never any job / any actor.
    expect(mig.match(/public\.app_ctx_get\('job_name'\) = 'ext_verify'/g)).toHaveLength(5);
    expect(mig).not.toContain("job_name') IS NOT NULL");
    // R2/R3 guards live in the webhook door; the old 6-arg door is dropped.
    expect(mig).toContain("DROP FUNCTION IF EXISTS public.payments_webhook_record(text, text, text, text, text, text)");
    expect(mig).toContain("'amount_mismatch'");
    expect(mig).toContain("v_cur IN ('succeeded', 'canceled')");
  });
});


describe("sms provider catalogue (ARC-03 Q21: rows, not a patched definition)", () => {
  it("migration carries the catalogue + full door and no stored-definition patch; exception line gone", () => {
    const root = join(__dirname, "..", "..", "..");
    const mig = readFileSync(join(root,
      "apps/api/prisma/migrations/202701011413_connectors69_payments_sms_local/migration.sql"), "utf8");
    expect(mig).not.toContain("pg_get_functiondef");
    expect(mig).toContain("CREATE TABLE IF NOT EXISTS public.cat_outbound_channel_provider");
    expect(mig).toContain("cat_outbound_channel_provider_upsert('sms', 'local_http', 3, '202701011413')");
    expect(mig).toContain("FROM public.cat_outbound_channel_provider c WHERE c.channel = p_key");
    // 9626 WhatsApp template keys and the 9627 auth-none rule survive the full redefinition.
    expect(mig).toContain("approved_template_name");
    expect(mig).toContain("coalesce(cur.definition ->> 'auth', '') <> 'none'");
    const exc = readFileSync(join(root, "tools/checks/catalogue-patch-exceptions.txt"), "utf8");
    expect(exc).not.toContain("202701011413_connectors69_payments_sms_local");
  });
});

// ---- execution proof as sham_app (real door, rolled back) ----
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";
let execDb: PgClient;
beforeAll(async () => { execDb = await superDb(); });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query("SET LOCAL ROLE sham_app");
  // On error the transaction is aborted: RESET ROLE would itself fail and
  // mask the real refusal. The caller's ROLLBACK TO SAVEPOINT restores the
  // role, so only reset after a successful run.
  const out = await run();
  await execDb.query("RESET ROLE");
  return out;
}
describe("payments webhook door execution proof as sham_app", () => {
  it("no context / wrong job / direct table access refused; ext_verify records once, amount + transition guards hold", async () => {
    const pol = await execDb.query(
      `SELECT tablename, qual, with_check FROM pg_policies
        WHERE schemaname = 'public'
          AND policyname IN ('payment_transactions_definer', 'payment_webhook_events_definer')
        ORDER BY tablename`);
    expect(pol.rows).toHaveLength(2);
    for (const r of pol.rows) {
      expect(r.qual, r.tablename).toContain("ext_verify");
      expect(r.qual, r.tablename).not.toBe("true");
      expect(r.with_check, r.tablename).toContain("ext_verify");
      expect(r.with_check, r.tablename).not.toBe("true");
    }
    expect(pol.rows[0].qual).toContain("created_by");
    await execDb.query("BEGIN");
    try {
      const stamp = Date.now();
      const reference = `REF-GUARD-${stamp}`;
      await execDb.query(
        `INSERT INTO public.payment_transactions
           (provider, provider_ref, reference, amount_minor, currency, status)
         VALUES ('stripe', $1, $2, 1250, 'USD', 'created')`,
        [`pi_guard_${stamp}`, reference]);
      const call = (eventId: string, status: string, amount: number | null, currency: string | null) =>
        asApp(async () => (await execDb.query(
          `SELECT public.payments_webhook_record('stripe', $1, 'payment_intent.succeeded',
             $2, NULL, $3, $4, $5) AS j`,
          [eventId, reference, status, amount, currency])).rows[0].j);
      const txStatus = async () => (await execDb.query(
        `SELECT status FROM public.payment_transactions WHERE reference = $1`,
        [reference])).rows[0].status;
      // No context: RLS refuses the event insert.
      await beginAs(execDb, null, {});
      await execDb.query("SAVEPOINT no_ctx");
      await expect(call(`evt_guard_${stamp}`, "succeeded", 1250, "USD"))
        .rejects.toThrow(/row-level security|permission denied/i);
      await execDb.query("ROLLBACK TO SAVEPOINT no_ctx");
      // A different job is outside the row scope too.
      await beginAs(execDb, null, { via: "job", jobName: "itsm_sync" });
      await execDb.query("SAVEPOINT wrong_job");
      await expect(call(`evt_guard_${stamp}`, "succeeded", 1250, "USD"))
        .rejects.toThrow(/row-level security|permission denied/i);
      await execDb.query("ROLLBACK TO SAVEPOINT wrong_job");
      // Direct table access as sham_app: no sham_app policy exists, so the
      // row is invisible and a direct insert is refused by RLS.
      const direct = await asApp(async () => execDb.query(
        `SELECT * FROM public.payment_transactions WHERE reference = $1`, [reference]));
      expect(direct.rows).toHaveLength(0);
      await execDb.query("SAVEPOINT direct");
      await expect(asApp(async () => execDb.query(
        `INSERT INTO public.payment_transactions
           (provider, provider_ref, reference, amount_minor, currency)
         VALUES ('stripe', 'pi_direct', $1, 1, 'USD')`, [`REF-DIRECT-${stamp}`])))
        .rejects.toThrow(/row-level security|permission denied/i);
      await execDb.query("ROLLBACK TO SAVEPOINT direct");
      await beginAs(execDb, null, { via: "job", jobName: "ext_verify" });
      // R2: wrong amount or currency records the event but moves nothing.
      expect(await call(`evt_amt_${stamp}`, "succeeded", 999, "USD"))
        .toMatchObject({ accepted: true, duplicate: false, applied: false, amount_mismatch: true });
      expect(await txStatus()).toBe("created");
      expect(await call(`evt_cur_${stamp}`, "succeeded", 1250, "EUR"))
        .toMatchObject({ applied: false, amount_mismatch: true });
      expect(await txStatus()).toBe("created");
      // Exact amount/currency succeeds; redelivery is a duplicate no-op.
      expect(await call(`evt_ok_${stamp}`, "succeeded", 1250, "USD"))
        .toMatchObject({ accepted: true, duplicate: false, applied: true, status: "succeeded" });
      expect(await call(`evt_ok_${stamp}`, "succeeded", 1250, "USD"))
        .toMatchObject({ accepted: true, duplicate: true, applied: false });
      // R3: terminal succeeded never regresses to failed/approved/created.
      expect(await call(`evt_fail_${stamp}`, "failed", 1250, "USD"))
        .toMatchObject({ applied: false, status: "succeeded" });
      expect(await call(`evt_appr_${stamp}`, "approved", 1250, "USD"))
        .toMatchObject({ applied: false, status: "succeeded" });
      expect(await txStatus()).toBe("succeeded");
    } finally { await execDb.query("ROLLBACK"); }
  });
});

describe("provider catalogue execution proof as sham_app", () => {
  it("writer denied to sham_app; door rejects an unseeded provider and accepts sms local_http", async () => {
    const admin = await makeAdmin(execDb);
    await execDb.query("BEGIN");
    try {
      await beginAs(execDb, admin.id, { stepupUntil: new Date(Date.now() + 3600_000) });
      const rows = await asApp(async () => execDb.query(
        `SELECT channel, provider FROM public.cat_outbound_channel_provider ORDER BY channel, ord`));
      expect(rows.rows).toHaveLength(7);
      expect(rows.rows).toContainEqual({ channel: "sms", provider: "local_http" });
      await execDb.query("SAVEPOINT writer");
      await expect(asApp(async () => execDb.query(
        `SELECT public.cat_outbound_channel_provider_upsert('sms', 'bogus', 9, 'test')`)))
        .rejects.toThrow(/permission denied/i);
      await execDb.query("ROLLBACK TO SAVEPOINT writer");
      const save = (key: string, provider: string) => asApp(async () => execDb.query(
        `SELECT public.admin_save_outbound_channel($1, false, $2, 'PMIS', NULL, false,
           '{}'::jsonb, 3, ARRAY[5], 'provider catalogue proof', NULL) AS j`, [key, provider]));
      await execDb.query("SAVEPOINT unseeded");
      await expect(save("sms", "bogus_provider")).rejects.toThrow();
      await execDb.query("ROLLBACK TO SAVEPOINT unseeded");
      await execDb.query("SAVEPOINT wrong_channel");
      await expect(save("whatsapp", "twilio")).rejects.toThrow();
      await execDb.query("ROLLBACK TO SAVEPOINT wrong_channel");
      await save("sms", "local_http");
      const cur = await execDb.query(
        `SELECT provider FROM public.outbound_channels WHERE channel = 'sms'`);
      expect(cur.rows[0].provider).toBe("local_http");
    } finally { await execDb.query("ROLLBACK"); }
  });
});
