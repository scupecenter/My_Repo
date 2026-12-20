import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Injectable, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, createPublicKey, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { etagHeader, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/outbound.service';
import { isEd25519PublicKeyPem, publicKeyFingerprint, verifySignedLicense } from '../sales-readiness/signed-license';
import { StepUpService } from '../auth/step-up.service';
import { Auth, Public } from '../auth/decorators';
import {
  LANGUAGE_REFERENCE_FINGERPRINT, LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL,
} from './language-reference';
import type { AuthContext } from '../auth/auth.types';

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const paymentSchema = z.object({
  enabled: z.boolean(),
  provider: z.enum(['stripe', 'paypal', 'generic']).default('stripe'),
  base_url: httpsUrl.optional(),
  client_id: z.string().trim().max(300).default(''),
  secret: z.string().max(1000).optional(),
  clear_secret: z.boolean().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).default('USD'),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).default('/health'),
  checkout_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).default('/checkout'),
  webhook_secret: z.string().max(1000).optional(),
  clear_webhook_secret: z.boolean().optional(),
  status_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).default('/status'),
  settlement_timeout_minutes: z.number().int().min(1).max(10080).default(1440),
  reason,
}).strict();
const paymentTestSchema = paymentSchema.omit({ enabled: true, reason: true });
const checkoutSchema = z.object({
  invoice_id: z.string().uuid(),
  idempotency_key: z.string().trim().regex(/^[A-Za-z0-9_-]{8,128}$/),
  success_url: httpsUrl, cancel_url: httpsUrl, reason,
}).strict();
const settlementStatusSchema = z.object({ invoice_id: z.string().uuid(), reason }).strict();
const rotateSecretSchema = z.object({
  secret: z.string().trim().min(1).max(2000), reason,
}).strict();
const revokeSecretSchema = z.object({
  confirm: z.literal(true), reason,
}).strict();
const licenseKeySchema = z.object({
  enabled: z.boolean(),
  public_key_pem: z.string().trim().max(4000).default(''),
  clear_key: z.boolean().optional(),
  confirm_replace: z.boolean().optional(),
  reason,
}).strict();
const packSchema = z.object({
  code: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
  name: z.string().trim().min(2).max(80),
  dir: z.enum(['ltr', 'rtl']).default('ltr'),
  translations: z.record(z.string().max(200), z.string().max(2000)),
}).strict();
const packSaveSchema = z.object({ pack: packSchema, enabled: z.boolean().default(true), reason }).strict();

type JsonValue = string | number | boolean | null | JsonValue[] | Json;
type Json = { [key: string]: JsonValue };
const jsonObj = (v: JsonValue | undefined): Json =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const jsonStr = (v: JsonValue | undefined, fallback = ''): string =>
  (typeof v === 'string' ? v : fallback);
const jsonArr = (v: JsonValue | undefined): Json[] =>
  (Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === 'object' && !Array.isArray(x)) : []);
const translationsOf = (v: JsonValue | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(jsonObj(v)).filter((e): e is [string, string] => typeof e[1] === 'string'));
const DEFAULT_BASE: Record<string, string> = { stripe: 'https://api.stripe.com', paypal: 'https://api-m.paypal.com' };
/**
 * The sealed secret is only ever sent to the provider's own host (PayPal sandbox included).
 * A settings editor must not be able to point Stripe/PayPal at another https host and collect
 * the stored secret there; only the generic provider takes an admin-chosen https base URL,
 * and that stays SSRF-checked and address-pinned (resolveWebhookUrl +
 * requestPinnedHttpsBody) on every call, so DNS cannot rebind between check and connect.
 */
const OFFICIAL_HOSTS: Record<string, string[]> = {
  stripe: ['api.stripe.com'],
  paypal: ['api-m.paypal.com', 'api-m.sandbox.paypal.com'],
};
/**
 * A stored secret belongs to the provider and host it was entered for. Switching the
 * provider (Stripe to generic, Stripe to PayPal) or the host (live to sandbox, one
 * generic gateway to another) without entering a fresh secret must never reuse the
 * sealed one, or the old provider's secret would be sent to the new host on the next
 * test, enable or checkout.
 */
export function storedSecretReusable(
  curProvider: string, curBaseUrl: string, nextProvider: string, nextBaseUrl: string,
): boolean {
  if (curProvider !== nextProvider) return false;
  try {
    const cur = new URL(curBaseUrl || DEFAULT_BASE[curProvider] || '');
    const next = new URL(nextBaseUrl || DEFAULT_BASE[nextProvider] || '');
    return cur.protocol === 'https:' && next.protocol === 'https:' && cur.host === next.host;
  } catch { return false; }
}
export function paymentHostProblem(provider: string, baseUrl: string): string | null {
  const hosts = OFFICIAL_HOSTS[provider];
  if (!hosts) return null;
  const host = (() => { try { return new URL(baseUrl).hostname; } catch { return null; } })();
  if (host === null) return 'The payment gateway base URL is not a valid URL.';
  return hosts.includes(host) ? null
    : `The ${provider} secret is only sent to ${hosts.join(' or ')}; ${host} was refused. Use the generic provider for another https gateway.`;
}
/** PayPal amounts are decimal strings; the minor-unit exponent depends on the currency. */
export function paypalAmount(amountMinor: number, currency: string): string {
  const zeroDecimal = ['HUF', 'JPY', 'TWD'];
  const threeDecimal = ['BHD', 'JOD', 'KWD', 'OMR', 'TND'];
  const code = currency.toUpperCase();
  if (zeroDecimal.includes(code)) return String(amountMinor);
  if (threeDecimal.includes(code)) return (amountMinor / 1000).toFixed(3);
  return (amountMinor / 100).toFixed(2);
}

export type LanguageCompleteness = {
  complete: boolean; total: number; valid: number; percent: number;
  missing_count: number; extra_count: number; error_count: number;
  missing: string[]; extra: string[]; errors: string[];
  reference_fingerprint: string;
};
const placeholderNames = (value: string): string[] =>
  [...new Set([...value.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1]!.trim()))].sort();
/**
 * Completeness of an added language pack against the built-in English reference
 * (activation 34): missing or empty keys and placeholder mismatches block enabling;
 * extra keys are reported and stripped before the pack reaches a screen. An
 * incomplete pack is a draft only - it is never enabled, listed in the switcher or
 * served as a live language.
 */
export function languageCompleteness(translations: Record<string, string>): LanguageCompleteness {
  const missing: string[] = []; const errors: string[] = [];
  for (const key of LANGUAGE_REFERENCE_KEYS) {
    const value = translations[key];
    if (value === undefined || value.trim() === '') { missing.push(key); continue; }
    const want = LANGUAGE_REFERENCE_PLACEHOLDERS[key] ?? '';
    const got = placeholderNames(value);
    const balanced = (value.match(/\{\{/g) ?? []).length === (value.match(/\}\}/g) ?? []).length
      && got.every((n) => /^[A-Za-z0-9_.-]+$/.test(n));
    if (!balanced || got.join(',') !== want) errors.push(key);
  }
  const extra = Object.keys(translations).filter((k) => !LANGUAGE_REFERENCE_KEYS.has(k)).sort();
  const valid = LANGUAGE_REFERENCE_TOTAL - missing.length - errors.length;
  return {
    complete: missing.length === 0 && errors.length === 0,
    total: LANGUAGE_REFERENCE_TOTAL, valid,
    percent: Math.floor((valid / LANGUAGE_REFERENCE_TOTAL) * 10000) / 100,
    missing_count: missing.length, extra_count: extra.length, error_count: errors.length,
    missing: missing.sort(), extra, errors: errors.sort(),
    reference_fingerprint: LANGUAGE_REFERENCE_FINGERPRINT,
  };
}
const completenessSummary = (c: LanguageCompleteness) => ({
  complete: c.complete, total: c.total, valid: c.valid, percent: c.percent,
  missing_count: c.missing_count, extra_count: c.extra_count, error_count: c.error_count,
  missing: c.missing.slice(0, 100), extra: c.extra.slice(0, 100), errors: c.errors.slice(0, 100),
  reference_fingerprint: c.reference_fingerprint,
});

/** Minor-unit exponent by currency (zero- and three-decimal currencies differ). */
export function currencyExponent(currency: string): number {
  const code = currency.toUpperCase();
  if (['HUF', 'JPY', 'TWD'].includes(code)) return 0;
  if (['BHD', 'JOD', 'KWD', 'OMR', 'TND'].includes(code)) return 3;
  return 2;
}
export function amountMinor(amount: number, currency: string): number {
  return Math.round(amount * 10 ** currencyExponent(currency));
}
function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'); const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}
/**
 * Verify a payment webhook signature with the sealed webhook secret. Stripe signs
 * `<timestamp>.<raw body>` (Stripe-Signature t=,v1=); a generic gateway signs the raw
 * body and sends `x-payment-signature: sha256=<hex>`. A stale timestamp is refused.
 * PayPal sends neither header, so a PayPal webhook is never trusted as signed here:
 * paymentWebhook settles it only from an authenticated query to PayPal itself.
 */
export function verifyPaymentWebhook(
  provider: string, secret: string, rawBody: string,
  headers: Record<string, string | string[] | undefined>, nowMs = Date.now(),
): boolean {
  if (!secret) return false;
  const h = (n: string) => { const v = headers[n]; return Array.isArray(v) ? v[0] : v; };
  if (provider === 'stripe') {
    const sig = h('stripe-signature') ?? '';
    const t = /(?:^|,)t=([0-9]{9,12})/.exec(sig)?.[1];
    const v1 = /(?:^|,)v1=([0-9a-f]{64})/i.exec(sig)?.[1];
    if (!t || !v1 || Math.abs(nowMs / 1000 - Number(t)) > 300) return false;
    return safeEqual(v1.toLowerCase(), hmacHex(secret, `${t}.${rawBody}`));
  }
  const sig = h('x-payment-signature') ?? '';
  const ts = h('x-payment-timestamp');
  if (ts !== undefined && (!/^[0-9]{9,12}$/.test(ts) || Math.abs(nowMs / 1000 - Number(ts)) > 300)) return false;
  return sig.startsWith('sha256=') && safeEqual(sig.slice(7).toLowerCase(), hmacHex(secret, rawBody));
}
/** Map a provider checkout/order/webhook payload to one settlement state. */
export function settlementStateOf(provider: string, data: Json): string {
  // A refunded Stripe charge still carries status 'succeeded', so its event type
  // decides before the generic status fields below.
  if (String(data.type ?? '').toLowerCase() === 'charge.refunded') {
    return data.refunded === true ? 'refunded' : 'pending';
  }
  const raw = String(data.payment_status ?? data.status ?? data.state ?? data.type ?? '').toLowerCase();
  if (['paid', 'complete', 'completed', 'succeeded', 'success', 'captured', 'checkout.session.completed',
    'checkout.session.async_payment_succeeded', 'payment_intent.succeeded',
    'checkout.order.approved', 'payment.capture.completed'].includes(raw)) return 'paid';
  if (['refunded', 'refund', 'payment.capture.refunded'].includes(raw)) return 'refunded';
  if (['cancelled', 'canceled', 'expired', 'checkout.session.expired',
    'payment_intent.canceled'].includes(raw)) return 'cancelled';
  if (['failed', 'failure', 'denied', 'declined', 'payment_intent.payment_failed',
    'checkout.session.async_payment_failed'].includes(raw)) return 'failed';
  return 'pending';
}

/**
 * Activation settings (migration 12424): payment gateway, signed-license vendor key and added
 * languages. The admin enters the values, tests them against the real server, enables or
 * disables them, and wipes the secret or key - no server-environment edit and no extra code.
 * Secrets are sealed (AES-256-GCM, AAD per setting) and never returned.
 */
@Injectable()
export class ActivationService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(key: string): Promise<{ value: Json; version: number }> {
    const j = await this.door.rawDoorJ(Prisma.sql`SELECT activation_setting_json(${key}::text) AS j`);
    return (j as { value: Json; version: number } | null) ?? { value: {}, version: 0 };
  }
  // version is the parsed If-Match: null is `*` (any version), which the database
  // door accepts as no precondition (admin_save_activation_setting, migration 12424).
  private async save(key: string, value: Json, why: string, version: number | null): Promise<{ value: Json; version: number }> {
    return this.door.doorJ<{ value: Json; version: number }>(Prisma.sql`
      SELECT admin_save_activation_setting(${key}::text, ${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
  }
  /** One gateway call through the pinned-address door: the URL is resolved and
   * validated once, and the socket can only reach those validated addresses. */
  private async gatewayCall(baseUrl: string, path: string,
    opts: { method?: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
  ): Promise<{ status: number; ok: boolean; text: string }> {
    const resolved = await resolveWebhookUrl(`${baseUrl}${path}`);
    if ('error' in resolved) throw new Error(`address refused: ${resolved.error}`);
    const r = await requestPinnedHttpsBody(resolved.target, {
      method: opts.method ?? 'GET', headers: opts.headers, body: opts.body,
      timeoutMs: opts.timeoutMs ?? 15_000, maxResponseBytes: 1_000_000,
    });
    return { status: r.status, ok: r.status >= 200 && r.status < 300, text: r.body.toString('utf8') };
  }
  private seal(aad: string, secret: string): string {
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return encryptSecret(key, aad, Buffer.from(secret, 'utf8'));
  }
  private unseal(aad: string, enc: string): string {
    if (!enc) return '';
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    return decryptSecret(key, aad, enc).toString('utf8');
  }

  // ---- Payment gateway ----
  private paymentDto(value: Json, version: number) {
    return {
      enabled: value.enabled === true, provider: value.provider ?? 'stripe',
      base_url: value.base_url ?? DEFAULT_BASE[jsonStr(value.provider, 'stripe')] ?? '',
      client_id: value.client_id ?? '', has_secret: Boolean(value.secret_enc),
      currency: value.currency ?? 'USD', test_path: value.test_path ?? '/health',
      checkout_path: value.checkout_path ?? '/checkout',
      has_webhook_secret: Boolean(value.webhook_secret_enc),
      status_path: value.status_path ?? '/status',
      settlement_timeout_minutes: Number(value.settlement_timeout_minutes ?? 1440),
      secret_generation: Number(value.secret_generation ?? (value.secret_enc ? 1 : 0)),
      secret_rotated_at: value.secret_rotated_at ?? null,
      secret_revoked_at: value.secret_revoked_at ?? null, version,
    };
  }
  async getPayment() {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = await this.setting('payment.gateway');
    return this.paymentDto(s.value, s.version);
  }
  private async paymentCandidate(b: z.infer<typeof paymentTestSchema>) {
    const cur = (await this.setting('payment.gateway')).value;
    const baseUrl = (b.base_url ?? DEFAULT_BASE[b.provider] ?? '').replace(/\/$/, '');
    const reusable = storedSecretReusable(
      jsonStr(cur.provider, 'stripe'), jsonStr(cur.base_url), b.provider, baseUrl);
    const secret = b.secret ?? (b.clear_secret || !reusable
      ? '' : this.unseal('payment:gateway', jsonStr(cur.secret_enc)));
    return { ...b, base_url: baseUrl, secret };
  }
  private async probePayment(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): Promise<{ ok: boolean; detail: string }> {
    if (!c.base_url || !c.secret) return { ok: false, detail: 'Base URL and secret are both needed to test.' };
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) return { ok: false, detail: hostProblem };
    try {
      let res: { status: number; ok: boolean; text: string };
      if (c.provider === 'stripe') {
        res = await this.gatewayCall(c.base_url, '/v1/account', { headers: { Authorization: `Bearer ${c.secret}` } });
      } else if (c.provider === 'paypal') {
        if (!c.client_id) return { ok: false, detail: 'PayPal needs the client id as well as the secret.' };
        res = await this.gatewayCall(c.base_url, '/v1/oauth2/token', {
          method: 'POST',
          headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=client_credentials',
        });
      } else {
        res = await this.gatewayCall(c.base_url, c.test_path, { headers: { Authorization: `Bearer ${c.secret}` } });
      }
      return res.ok
        ? { ok: true, detail: `Connected: ${c.provider} answered ${res.status} with the entered credentials.` }
        : { ok: false, detail: `${c.provider} refused the credentials (${res.status}).` };
    } catch (e) { return { ok: false, detail: `Connection failed: ${(e as Error).message}` }; }
  }
  async testPayment(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    return this.probePayment(await this.paymentCandidate(parse(paymentTestSchema, raw)));
  }
  async putPayment(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(paymentSchema, raw);
    if (b.enabled) {
      const result = await this.probePayment(await this.paymentCandidate(b));
      if (!result.ok) throw problems.validation([{ path: '/provider', code: 'connection_failed', message: result.detail }],
        'The payment gateway was not enabled: the connection test failed, so nothing was saved.');
    }
    const cur = (await this.setting('payment.gateway')).value;
    const baseUrl = b.base_url ?? DEFAULT_BASE[b.provider] ?? '';
    // Saving a provider/host switch without a fresh secret wipes the old sealed
    // secret instead of carrying it to the new host (see storedSecretReusable).
    const reusable = storedSecretReusable(jsonStr(cur.provider, 'stripe'), jsonStr(cur.base_url), b.provider, baseUrl);
    // Wipe is clear_secret while disabled (the Settings wipe button): every entered value goes,
    // not only the secret, so no base URL, client id, currency or path survives to be re-enabled
    // by accident. Disabling without clear_secret keeps the configuration.
    const wiped = b.clear_secret === true && !b.enabled;
    const gen = Number(cur.secret_generation ?? (cur.secret_enc ? 1 : 0));
    const now = new Date().toISOString();
    const secretMeta = {
      secret_generation: b.secret || b.clear_secret ? gen + 1 : gen,
      secret_rotated_at: b.secret ? now : cur.secret_rotated_at ?? null,
      secret_revoked_at: b.clear_secret ? now : b.secret ? null : cur.secret_revoked_at ?? null,
    };
    const value = wiped
      ? { enabled: false, provider: 'stripe', base_url: DEFAULT_BASE.stripe ?? '', client_id: '',
          currency: 'USD', test_path: '/health', checkout_path: '/checkout', secret_enc: '',
          webhook_secret_enc: '', status_path: '/status', settlement_timeout_minutes: 1440, ...secretMeta }
      : {
          enabled: b.enabled, provider: b.provider, base_url: baseUrl,
          client_id: b.client_id, currency: b.currency.toUpperCase(), test_path: b.test_path, checkout_path: b.checkout_path,
          secret_enc: b.clear_secret ? '' : b.secret ? this.seal('payment:gateway', b.secret)
            : reusable ? cur.secret_enc ?? '' : '',
          webhook_secret_enc: b.clear_webhook_secret ? '' : b.webhook_secret
            ? this.seal('payment:webhook', b.webhook_secret)
            : reusable ? cur.webhook_secret_enc ?? '' : '',
          status_path: b.status_path, settlement_timeout_minutes: b.settlement_timeout_minutes,
          ...secretMeta,
        };
    const saved = await this.save('payment.gateway', value, b.reason, version);
    return this.paymentDto(saved.value, saved.version);
  }
  /**
   * Rotate the sealed payment secret from Settings (activation 50): step-up, reason and
   * If-Match, the new secret must differ from the sealed one and pass the real connection
   * test against the stored provider/host before anything is saved; on success the old
   * sealed text is discarded (revoked) and the generation advances. A failed test saves
   * nothing, so the working secret is never lost to a typo. The secret is never returned.
   */
  async rotatePaymentSecret(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(rotateSecretSchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('payment.gateway')).value;
    if (!cur.secret_enc) throw problems.badRequest('No payment secret is stored to rotate. Enter one in Settings first.');
    if (this.unseal('payment:gateway', jsonStr(cur.secret_enc)) === b.secret) {
      throw problems.validation([{ path: '/secret', code: 'unchanged', message: 'The new secret is the same as the stored one; rotation needs a different secret.' }],
        'The payment secret was not rotated: enter a different secret.');
    }
    const candidate = await this.paymentCandidate({
      provider: jsonStr(cur.provider, 'stripe') as 'stripe' | 'paypal' | 'generic',
      base_url: typeof cur.base_url === 'string' ? cur.base_url : undefined, client_id: jsonStr(cur.client_id),
      secret: b.secret, currency: jsonStr(cur.currency, 'USD'),
      test_path: jsonStr(cur.test_path, '/health'), checkout_path: jsonStr(cur.checkout_path, '/checkout'),
      status_path: jsonStr(cur.status_path, '/status'),
      settlement_timeout_minutes: Number(cur.settlement_timeout_minutes ?? 1440),
    });
    const result = await this.probePayment(candidate);
    if (!result.ok) throw problems.validation([{ path: '/secret', code: 'connection_failed', message: result.detail }],
      'The payment secret was not rotated: the connection test with the new secret failed, so nothing was saved.');
    const gen = Number(cur.secret_generation ?? 1);
    const rest = { ...cur }; delete rest.version;
    const saved = await this.save('payment.gateway', {
      ...rest, secret_enc: this.seal('payment:gateway', b.secret),
      secret_generation: gen + 1, secret_rotated_at: new Date().toISOString(), secret_revoked_at: null,
    }, b.reason, version);
    return this.paymentDto(saved.value, saved.version);
  }
  /**
   * Revoke the sealed payment secret from Settings (activation 50): step-up, explicit
   * confirm, reason and If-Match. The sealed text is deleted, the gateway is disabled and
   * checkout fails closed until a new secret is entered and tested. Configuration other
   * than the secret is kept so re-activation is data entry only.
   */
  async revokePaymentSecret(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(revokeSecretSchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('payment.gateway')).value;
    if (!cur.secret_enc) throw problems.badRequest('No payment secret is stored to revoke.');
    const gen = Number(cur.secret_generation ?? 1);
    const rest = { ...cur }; delete rest.version;
    const saved = await this.save('payment.gateway', {
      ...rest, enabled: false, secret_enc: '',
      secret_generation: gen + 1, secret_revoked_at: new Date().toISOString(),
    }, b.reason, version);
    return this.paymentDto(saved.value, saved.version);
  }
  private async invoiceById(invoiceId: string): Promise<Json> {
    const inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_json(${invoiceId}::uuid) AS j`);
    if (!inv) throw problems.notFound('The invoice does not exist.');
    return inv;
  }
  private async gatewaySettings() {
    const cur = (await this.setting('payment.gateway')).value;
    if (cur.enabled !== true) throw problems.badRequest('The payment gateway is off. Enable it in Settings first.');
    if (!cur.secret_enc) throw problems.badRequest('The payment secret was revoked or never entered. Rotate in a new secret in Settings first.');
    const c = await this.paymentCandidate({
      provider: jsonStr(cur.provider, 'stripe') as 'stripe' | 'paypal' | 'generic',
      base_url: typeof cur.base_url === 'string' ? cur.base_url : undefined, client_id: jsonStr(cur.client_id),
      currency: jsonStr(cur.currency, 'USD'), test_path: jsonStr(cur.test_path, '/health'),
      checkout_path: jsonStr(cur.checkout_path, '/checkout'),
      status_path: jsonStr(cur.status_path, '/status'),
      settlement_timeout_minutes: Number(cur.settlement_timeout_minutes ?? 1440),
    });
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) throw problems.badRequest(hostProblem);
    const resolved = await resolveWebhookUrl(c.base_url);
    if ('error' in resolved) throw problems.badRequest(`The payment gateway address was refused: ${resolved.error}`);
    return { cur, c };
  }
  private async paypalToken(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): Promise<string> {
    const tokenRes = await this.gatewayCall(c.base_url, '/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    const token = ((): { access_token?: string } => { try { return JSON.parse(tokenRes.text); } catch { return {}; } })();
    if (!tokenRes.ok || !token.access_token) throw problems.badRequest(`PayPal refused the credentials (${tokenRes.status}).`);
    return token.access_token;
  }
  /**
   * Create a real checkout for one approved invoice of the existing Invoices register
   * (activation 33): amount and currency come from the invoice itself, never the caller;
   * the idempotency key is passed to the provider and recorded on the invoice, so a
   * repeat with the same key returns the same session instead of a second payment.
   * success/cancel URLs are display only and never prove payment; settlement is the
   * signed webhook or the status query below.
   */
  async checkout(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(checkoutSchema, raw);
    const { c } = await this.gatewaySettings();
    const inv = await this.invoiceById(b.invoice_id);
    const data = jsonObj(inv.data);
    if (data.settlement_state === 'paid') {
      throw problems.badRequest('This invoice is already settled as paid through the gateway.');
    }
    // A repeat of the same request returns the live session only while it is still
    // pending; a failed, cancelled or excepted attempt never replays its dead URL,
    // so the invoice can be checked out again.
    if (data.gateway_idempotency_key === b.idempotency_key && data.gateway_url
        && data.settlement_state === 'pending') {
      return { id: data.gateway_ref ?? null, url: data.gateway_url, provider: c.provider,
        invoice_id: b.invoice_id, settlement_state: 'pending', duplicate: true };
    }
    const checkoutAt = Date.parse(String(data.gateway_checkout_at ?? ''));
    const timedOut = Number.isFinite(checkoutAt)
      && Date.now() - checkoutAt > c.settlement_timeout_minutes * 60_000;
    if (data.settlement_state === 'pending' && data.gateway_ref && !timedOut) {
      throw problems.badRequest('This invoice already has a pending checkout. Check its settlement status before creating another.');
    }
    if (data.settlement_state === 'pending' && data.gateway_ref && timedOut) {
      // The settlement timeout is the admin's bound on a pending session: ask the
      // provider first, and only supersede a session it still reports as pending.
      const checked = await this.querySettlement(b.invoice_id);
      if (checked.settlement_state === 'paid') {
        throw problems.badRequest('This invoice is already settled as paid through the gateway.');
      }
      if (checked.settlement_state === 'pending') {
        await this.applySettlement(b.invoice_id, String(data.gateway_ref), 'cancelled',
          null, null, 'settlement_timeout', null);
      }
    }
    // Reusing the key of a dead attempt would replay that session at the provider,
    // so a fresh attempt after failure/cancellation/timeout gets a derived key.
    const idempotencyKey = data.gateway_idempotency_key === b.idempotency_key && data.gateway_ref
      ? `${b.idempotency_key}-${String(data.gateway_ref)}`.slice(0, 128)
      : b.idempotency_key;
    if (data.invoice_state !== 'Approved' || inv.record_state !== 'approved') {
      throw problems.badRequest('Only an approved invoice can be paid through the gateway.');
    }
    const amount = Number(data.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw problems.badRequest('The invoice amount is not payable.');
    const currency = String(data.currency ?? c.currency).toUpperCase();
    const minor = amountMinor(amount, currency);
    const description = `Invoice ${String(data.invoice_no ?? b.invoice_id)}`;
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      const form = new URLSearchParams({
        mode: 'payment', success_url: b.success_url, cancel_url: b.cancel_url,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(minor),
        'line_items[0][price_data][product_data][name]': description,
        'metadata[invoice_id]': b.invoice_id, 'metadata[idempotency_key]': idempotencyKey,
        // Session metadata does not reach the PaymentIntent or its charge, so repeat
        // it there: payment_intent and charge.refunded webhooks then name the invoice.
        'payment_intent_data[metadata][invoice_id]': b.invoice_id,
        'payment_intent_data[metadata][idempotency_key]': idempotencyKey,
      });
      res = await this.gatewayCall(c.base_url, '/v1/checkout/sessions', {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/x-www-form-urlencoded',
          'Idempotency-Key': idempotencyKey }, body: form.toString(),
      });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      res = await this.gatewayCall(c.base_url, '/v2/checkout/orders', {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
          'PayPal-Request-Id': idempotencyKey },
        body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ description,
          custom_id: b.invoice_id,
          amount: { currency_code: currency, value: paypalAmount(minor, currency) } }],
          application_context: { return_url: b.success_url, cancel_url: b.cancel_url } }),
      });
    } else {
      res = await this.gatewayCall(c.base_url, c.checkout_path, {
        method: 'POST', timeoutMs: 20_000,
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ invoice_id: b.invoice_id, idempotency_key: idempotencyKey,
          amount_minor: minor, currency, description,
          success_url: b.success_url, cancel_url: b.cancel_url }),
      });
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) throw problems.badRequest(`The gateway refused the checkout (${res.status}).`);
    const url = out.url ?? jsonArr(out.links).find((l) => l.rel === 'approve')?.href ?? null;
    if (!url || !out.id) throw problems.badRequest('The gateway created no payment URL.');
    const recorded = await this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_checkout_record(${b.invoice_id}::uuid, ${idempotencyKey}::text,
        ${String(out.id)}::text, ${minor}::bigint, ${currency}::text, ${String(url)}::text,
        ${c.provider}::text) AS j`);
    if (recorded.duplicate === true && recorded.gateway_ref !== String(out.id)) {
      throw problems.badRequest('This invoice already has a pending checkout. Check its settlement status before creating another.');
    }
    return { id: String(out.id), url: String(url), provider: c.provider, invoice_id: b.invoice_id,
      settlement_state: recorded.settlement_state ?? 'pending', duplicate: recorded.duplicate === true };
  }
  private async applySettlement(invoiceId: string, ref: string, state: string,
    minor: number | null, currency: string | null, source: string, eventId: string | null): Promise<Json> {
    return this.door.doorJ<Json>(Prisma.sql`
      SELECT payment_settlement_apply(${invoiceId}::uuid, ${ref}::text, ${state}::text,
        ${minor}::bigint, ${currency}::text, ${source}::text, ${eventId}::text) AS j`);
  }
  /** Ask the gateway for the settlement state of an invoice checkout and apply it once. */
  async settlementStatus(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(settlementStatusSchema, raw);
    return this.querySettlement(b.invoice_id);
  }
  private async querySettlement(invoiceId: string) {
    const { c } = await this.gatewaySettings();
    const inv = await this.invoiceById(invoiceId);
    const data = jsonObj(inv.data);
    const ref = String(data.gateway_ref ?? '');
    if (!ref) throw problems.badRequest('This invoice has no gateway checkout to check.');
    let res: { status: number; ok: boolean; text: string };
    if (c.provider === 'stripe') {
      res = await this.gatewayCall(c.base_url, `/v1/checkout/sessions/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
    } else if (c.provider === 'paypal') {
      const token = await this.paypalToken(c);
      res = await this.gatewayCall(c.base_url, `/v2/checkout/orders/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${token}` } });
      const order = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
      if (res.ok && String(order.status).toUpperCase() === 'APPROVED') {
        res = await this.gatewayCall(c.base_url, `/v2/checkout/orders/${encodeURIComponent(ref)}/capture`, {
          method: 'POST', timeoutMs: 20_000,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
            'PayPal-Request-Id': String(data.gateway_idempotency_key ?? ref) },
          body: '{}',
        });
      }
    } else {
      res = await this.gatewayCall(c.base_url,
        `${c.status_path}/${encodeURIComponent(ref)}`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
    }
    const out = ((): Json => { try { return JSON.parse(res.text); } catch { return {}; } })();
    if (!res.ok) throw problems.badRequest(`The gateway refused the status query (${res.status}).`);
    const unit = jsonArr(out.purchase_units)[0];
    const unitAmount = jsonObj(unit?.amount);
    const capture = jsonArr(jsonObj(unit?.payments).captures)[0];
    const captureAmount = jsonObj(capture?.amount);
    let state = settlementStateOf(c.provider, out);
    let refundedMinor: number | null = null;
    // A refunded PayPal capture leaves the order COMPLETED, so the capture state,
    // not the order state, is the settlement truth for a refund.
    if (String(capture?.status ?? '').toUpperCase() === 'REFUNDED') {
      state = 'refunded';
      if (captureAmount.value) {
        refundedMinor = amountMinor(Number(captureAmount.value),
          String(captureAmount.currency_code ?? data.gateway_currency ?? c.currency));
      }
    }
    // A refunded Stripe charge leaves the checkout session complete/paid, so a
    // paid session is checked against its PaymentIntent's latest charge.
    if (c.provider === 'stripe' && state === 'paid' && typeof out.payment_intent === 'string') {
      const piRes = await this.gatewayCall(c.base_url,
        `/v1/payment_intents/${encodeURIComponent(out.payment_intent)}?expand[]=latest_charge`,
        { headers: { Authorization: `Bearer ${c.secret}` } });
      const pi = ((): Json => { try { return JSON.parse(piRes.text); } catch { return {}; } })();
      const charge = jsonObj(pi.latest_charge);
      if (piRes.ok && charge.refunded === true && typeof charge.amount_refunded === 'number') {
        state = 'refunded'; refundedMinor = charge.amount_refunded;
      }
    }
    const minor = refundedMinor ?? (typeof out.amount_total === 'number' ? out.amount_total
      : typeof out.amount_received === 'number' ? out.amount_received
      : typeof out.amount_minor === 'number' ? out.amount_minor
      : unitAmount.value ? amountMinor(Number(unitAmount.value), String(unitAmount.currency_code ?? data.gateway_currency ?? c.currency))
      : null);
    const currency = String(out.currency ?? out.currency_code ?? captureAmount.currency_code
      ?? unitAmount.currency_code ?? data.gateway_currency ?? c.currency).toUpperCase();
    const applied = await this.applySettlement(invoiceId, ref, state, minor, currency, 'status_query', null);
    return { invoice_id: invoiceId, provider: c.provider, gateway_ref: ref,
      settlement_state: String(applied.settlement_state ?? state), duplicate: applied.duplicate === true };
  }
  /**
   * Signed payment webhook (activation 33). Public route, authenticated only by the
   * sealed webhook secret signature; an unsigned, stale or mismatched event changes
   * nothing. Event ids are deduplicated on the invoice itself.
   */
  async paymentWebhook(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>) {
    const cur = (await this.setting('payment.gateway')).value;
    const provider = String(cur.provider ?? 'stripe');
    if (provider === 'paypal') {
      // PayPal does not sign webhooks with the sealed secret, so the payload is only
      // a hint naming the invoice; settlement is read back from PayPal itself with
      // the sealed credentials and applied from that answer alone. A forged webhook
      // can therefore trigger a status query, never a payment.
      const event = ((): Json => { try { return JSON.parse(rawBody?.toString('utf8') ?? ''); } catch { return {}; } })();
      const obj = event.resource !== undefined ? jsonObj(event.resource) : event;
      const unit = jsonArr(obj.purchase_units)[0];
      const invoiceId = String(unit?.custom_id ?? obj.custom_id ?? event.invoice_id ?? '');
      const ref = String(jsonObj(jsonObj(obj.supplementary_data).related_ids).order_id ?? obj.id ?? '');
      let inv: Json | null = null;
      if (invoiceId) inv = await this.door.doorJ<Json | null>(
        Prisma.sql`SELECT payment_invoice_json(${invoiceId}::uuid) AS j`).catch(() => null);
      if (!inv && ref) inv = await this.door.doorJ<Json | null>(
        Prisma.sql`SELECT payment_invoice_by_ref_json(${ref}::text) AS j`);
      if (!inv) throw problems.notFound('The webhook names no known invoice checkout.');
      const applied = await this.querySettlement(String(inv.id));
      return { received: true, ...applied };
    }
    if (!cur.webhook_secret_enc) throw problems.badRequest('No webhook secret is stored. Enter one in Settings first.');
    const raw = rawBody?.toString('utf8') ?? '';
    const secret = this.unseal('payment:webhook', jsonStr(cur.webhook_secret_enc));
    if (!verifyPaymentWebhook(provider, secret, raw, headers)) {
      throw problems.badRequest('The webhook signature was refused.');
    }
    const event = ((): Json => { try { return JSON.parse(raw); } catch { return {}; } })();
    const obj = jsonObj(jsonObj(event.data).object ?? event.resource ?? event);
    const ref = String(obj.id ?? event.gateway_ref ?? '');
    const invoiceId = String(jsonObj(obj.metadata).invoice_id ?? obj.custom_id ?? event.invoice_id ?? '');
    let inv: Json | null = null;
    if (invoiceId) inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_json(${invoiceId}::uuid) AS j`).catch(() => null);
    if (!inv && ref) inv = await this.door.doorJ<Json | null>(
      Prisma.sql`SELECT payment_invoice_by_ref_json(${ref}::text) AS j`);
    if (!inv) throw problems.notFound('The webhook names no known invoice checkout.');
    const unit = jsonArr(obj.purchase_units)[0];
    const objAmount = jsonObj(obj.amount);
    const unitAmount = jsonObj(unit?.amount);
    const minor = typeof obj.amount_refunded === 'number' && obj.refunded === true ? obj.amount_refunded
      : typeof obj.amount_total === 'number' ? obj.amount_total
      : typeof obj.amount_received === 'number' ? obj.amount_received
      : typeof obj.amount_minor === 'number' ? obj.amount_minor
      : typeof objAmount.value === 'string' ? amountMinor(Number(objAmount.value), String(objAmount.currency_code ?? 'USD'))
      : unitAmount.value ? amountMinor(Number(unitAmount.value), String(unitAmount.currency_code ?? 'USD'))
      : null;
    const currency = String(obj.currency ?? obj.currency_code ?? objAmount.currency_code
      ?? unitAmount.currency_code ?? '').toUpperCase() || null;
    // Stripe PaymentIntent/charge events carry their own pi_/ch_ id, not the
    // checkout session ref stored on the invoice; their signed invoice metadata
    // is the identity, so they settle against the stored session ref. A session
    // event naming another session still mismatches and becomes an exception.
    const storedRef = jsonStr(jsonObj(inv.data).gateway_ref);
    const effectiveRef = provider === 'stripe' && /^(pi_|ch_)/.test(ref) && storedRef ? storedRef : ref;
    const applied = await this.applySettlement(String(inv.id), effectiveRef || storedRef,
      settlementStateOf(provider, { ...obj, type: event.type ?? null }), minor, currency, 'webhook',
      event.id ? String(event.id) : null);
    return { received: true, invoice_id: String(inv.id), ...applied };
  }

  // ---- Signed-license vendor key (entered in Settings, not a server file) ----
  private licenseDto(value: Json, version: number) {
    let fingerprint: string | null = null;
    const pem = jsonStr(value.public_key_pem);
    if (pem) { try { fingerprint = publicKeyFingerprint(pem); } catch { fingerprint = null; } }
    return { enabled: value.enabled === true, has_key: Boolean(pem), fingerprint, version };
  }
  async getLicenseKey() {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = await this.setting('license.vendor_key');
    return this.licenseDto(s.value, s.version);
  }
  /** Test a vendor public key: it must be a readable Ed25519 key; a sample document is verified when given. */
  async testLicenseKey(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ public_key_pem: z.string().trim().max(4000),
      document: z.unknown().optional() }).strict(), raw);
    if (b.public_key_pem.includes('REPLACE_WITH')) {
      return { ok: false, detail: 'That is the release placeholder, not a vendor public key. Paste the real Ed25519 public key PEM.' };
    }
    if (b.public_key_pem.includes('PRIVATE KEY')) {
      return { ok: false, detail: 'That is a private key. The private key never enters this system; paste the vendor public key PEM only.' };
    }
    let key;
    try { key = createPublicKey(b.public_key_pem); }
    catch { return { ok: false, detail: 'That is not a readable public key PEM.' }; }
    if (key.asymmetricKeyType !== 'ed25519') return { ok: false, detail: `The key is ${key.asymmetricKeyType}; a signed license needs an Ed25519 key.` };
    const fingerprint = publicKeyFingerprint(b.public_key_pem);
    // Verification always runs; an absent sample simply cannot verify, and only
    // then does the answer fall back to the key-only result. The presence of a
    // sample never decides whether the signature check happens.
    let verifyDetail: string | null = null;
    try { verifySignedLicense(b.document, b.public_key_pem, ''); }
    catch (e) { verifyDetail = (e as Error).message; }
    if (verifyDetail === null) {
      return { ok: true, fingerprint, detail: 'The key is Ed25519 and the sample license verifies against it.' };
    }
    if (b.document === undefined) {
      return { ok: true, fingerprint, detail: 'The key is a readable Ed25519 public key.' };
    }
    return { ok: false, fingerprint, detail: verifyDetail };
  }
  /** Install, replace or wipe the vendor public key (the trust anchor): admin.settings
   * edit, a fresh step-up, a reason and the audited activation door. A placeholder or a
   * private key is never saved, the fingerprint must match the trusted fingerprint in
   * the signed-update trust settings when one is entered there, and replacing the key
   * under an existing signed license needs an explicit confirm so it never breaks silently. */
  async putLicenseKey(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(licenseKeySchema, raw);
    await this.stepUp.require(auth);
    const cur = (await this.setting('license.vendor_key')).value;
    const pem = b.clear_key ? '' : b.public_key_pem || jsonStr(cur.public_key_pem);
    // A non-empty key is validated even while disabled: garbage is never stored to fail later
    // at enable or import time, and enabling still requires a passing test on the same value.
    if (pem && !isEd25519PublicKeyPem(pem)) {
      const result = await this.testLicenseKey({ public_key_pem: pem });
      throw problems.validation([{ path: '/public_key_pem', code: 'invalid', message: result.detail }],
        'The vendor key was not saved: the test failed, so nothing was saved.');
    } else if (!pem && b.enabled) {
      throw problems.validation([{ path: '/public_key_pem', code: 'invalid', message: 'Paste the vendor public key before enabling it.' }],
        'The vendor key was not enabled: no key was entered, so nothing was saved.');
    }
    if (pem) {
      const fingerprint = publicKeyFingerprint(pem);
      const trust = await this.door.doorJ<{ settings?: { trusted_key_fingerprint?: string } }>(
        Prisma.sql`SELECT sales_update_trust_settings_state() AS j`).catch(() => null);
      const trusted = (trust?.settings?.trusted_key_fingerprint ?? '').trim().toLowerCase();
      if (trusted && trusted !== fingerprint) {
        throw problems.validation([{ path: '/public_key_pem', code: 'key_mismatch',
          message: 'The vendor public key fingerprint does not match the trusted key fingerprint in the signed-update trust settings.' }],
          'The vendor key was not saved: its fingerprint does not match the trusted fingerprint.');
      }
    }
    const changing = pem !== (cur.public_key_pem ?? '') || b.enabled !== (cur.enabled === true);
    if (changing && !b.confirm_replace) {
      const lic = await this.door.doorJ<{ signed?: boolean; signing_key_fingerprint?: string | null; license_id?: string | null }>(
        Prisma.sql`SELECT license_signed_state() AS j`).catch(() => null);
      const newFingerprint = pem && b.enabled ? publicKeyFingerprint(pem) : null;
      if (lic?.signed && lic.signing_key_fingerprint && lic.signing_key_fingerprint !== newFingerprint) {
        throw problems.validation([{ path: '/confirm_replace', code: 'confirm_replace',
          message: `A signed license (${lic.license_id ?? 'installed'}) was verified with the current vendor key. ` +
            'Replacing, disabling or wiping the key means that license can no longer be re-verified; ' +
            'confirm the replacement explicitly to continue.' }],
          'The vendor key was not changed: confirm the replacement under the existing signed license first.');
      }
    }
    const saved = await this.save('license.vendor_key', { enabled: b.enabled, public_key_pem: pem }, b.reason, version);
    return this.licenseDto(saved.value, saved.version);
  }
  /** The Settings vendor key while enabled; signed-license verification uses this key only, with no server fallback. */
  async vendorKeyPem(): Promise<string | null> {
    const s = await this.setting('license.vendor_key');
    return s.value.enabled === true && s.value.public_key_pem ? String(s.value.public_key_pem) : null;
  }

  // ---- Added languages (language packs) ----
  private packs(value: Json): Json[] { return jsonArr(value.items); }
  async listLanguages() {
    const s = await this.setting('i18n.packs');
    return { items: this.packs(s.value).map((p) => {
      const translations = translationsOf(p.translations);
      const c = languageCompleteness(translations);
      const stored = jsonObj(p.completeness);
      return { code: p.code, name: p.name, dir: p.dir,
        enabled: p.enabled === true && c.complete, keys: Object.keys(translations).length,
        completeness: { ...completenessSummary(c),
          stale: Boolean(stored.reference_fingerprint)
            && stored.reference_fingerprint !== LANGUAGE_REFERENCE_FINGERPRINT,
          checked_at: stored.checked_at ?? null } };
    }), version: s.version };
  }
  async languagePack(code: string) {
    const s = await this.setting('i18n.packs');
    const pack = this.packs(s.value).find((p) => p.code === code && p.enabled === true);
    const storedTranslations = translationsOf(pack?.translations);
    if (!pack || !languageCompleteness(storedTranslations).complete) throw problems.notFound();
    // Extra keys never reach a screen: only the English reference key set is served.
    const translations = Object.fromEntries(
      Object.entries(storedTranslations).filter(([k]) => LANGUAGE_REFERENCE_KEYS.has(k)));
    return { code: pack.code, name: pack.name, dir: pack.dir, translations };
  }
  /** Test a language pack without saving it: shape, key count and placeholder sanity. */
  async testLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const pack = parse(packSchema, (raw as Json)?.pack ?? raw);
    const keys = Object.keys(pack.translations);
    if (/^(en|ar)(-|$)/i.test(pack.code)) {
      return { ok: false, detail: 'Arabic and English are built in; an added pack needs another code.', keys: keys.length };
    }
    if (keys.length === 0 || keys.length > 20000) {
      return { ok: false, detail: 'A language pack needs from 1 to 20000 translations.', keys: keys.length };
    }
    const totalChars = keys.reduce((sum, k) => sum + k.length + pack.translations[k]!.length, 0);
    if (totalChars > 5_000_000) {
      return { ok: false, detail: 'A language pack is limited to 5 MB of translations.', keys: keys.length };
    }
    const dangerous = keys.filter((k) => k === '__proto__' || k === 'constructor' || k === 'prototype');
    const completeness = languageCompleteness(pack.translations);
    if (dangerous.length) {
      return { ok: false, detail: `Translation keys not allowed: ${dangerous.join(', ')}`, keys: keys.length, completeness };
    }
    if (!completeness.complete) {
      return { ok: false, keys: keys.length, completeness,
        detail: `Draft only: ${completeness.percent}% complete against English `
          + `(${completeness.missing_count} missing, ${completeness.error_count} placeholder errors, `
          + `${completeness.extra_count} extra). It can be saved as a draft and enabled only at 100%.` };
    }
    return { ok: true, keys: keys.length, completeness,
      detail: `Complete ${pack.name} pack: all ${completeness.total} English keys translated`
        + (completeness.extra_count ? ` (${completeness.extra_count} extra keys are ignored).` : '.') };
  }
  async saveLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(packSaveSchema, raw);
    const result = await this.testLanguage({ pack: b.pack });
    const completeness = result.completeness ?? languageCompleteness(b.pack.translations);
    // A structurally invalid pack saves nothing; an incomplete one saves as a draft
    // only, and enabling it is refused until it is 100% complete against English.
    if (!result.completeness) {
      throw problems.validation([{ path: '/pack', code: 'invalid', message: result.detail }]);
    }
    if (b.enabled && !completeness.complete) {
      throw problems.validation([{ path: '/pack', code: 'incomplete',
        message: `${result.detail} Missing: ${completeness.missing.slice(0, 20).join(', ')}` }],
        'The language pack was not enabled: it is incomplete against English, so nothing was saved.');
    }
    const s = await this.setting('i18n.packs');
    const stored = { ...completenessSummary(completeness), checked_at: new Date().toISOString() };
    const items = [...this.packs(s.value).filter((p) => p.code !== b.pack.code),
      { ...b.pack, enabled: b.enabled, completeness: stored }];
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code: b.pack.code, enabled: b.enabled, version: saved.version,
      completeness: completenessSummary(completeness) };
  }
  async setLanguageEnabled(code: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ enabled: z.boolean(), reason }).strict(), raw);
    const s = await this.setting('i18n.packs');
    const pack = this.packs(s.value).find((p) => p.code === code);
    if (!pack) throw problems.notFound();
    const completeness = languageCompleteness(translationsOf(pack.translations));
    if (b.enabled && !completeness.complete) {
      throw problems.validation([{ path: '/enabled', code: 'incomplete',
        message: `${completeness.percent}% complete against English `
          + `(${completeness.missing_count} missing, ${completeness.error_count} placeholder errors). `
          + `Missing: ${completeness.missing.slice(0, 20).join(', ')}` }],
        'The language pack was not enabled: it is incomplete against English, so nothing was saved.');
    }
    const stored = { ...completenessSummary(completeness), checked_at: new Date().toISOString() };
    const items = this.packs(s.value).map((p) => p.code === code
      ? { ...p, enabled: b.enabled, completeness: stored } : p);
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code, enabled: b.enabled, version: saved.version,
      completeness: completenessSummary(completeness) };
  }
  async wipeLanguage(code: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.setting('i18n.packs');
    if (!this.packs(s.value).some((p) => p.code === code)) throw problems.notFound();
    const items = this.packs(s.value).filter((p) => p.code !== code);
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code, wiped: true, version: saved.version };
  }
}

@Controller('settings')
export class ActivationController {
  constructor(private readonly svc: ActivationService) {}

  @Get('payment')
  async getPayment(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPayment(); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put('payment')
  async putPayment(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putPayment(ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/test') @HttpCode(200)
  testPayment(@Body() body: unknown) { return this.svc.testPayment(body); }
  @Post('payment/rotate-secret') @HttpCode(200)
  async rotatePaymentSecret(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.rotatePaymentSecret(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/revoke-secret') @HttpCode(200)
  async revokePaymentSecret(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.revokePaymentSecret(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('payment/checkout') @HttpCode(200)
  checkout(@Body() body: unknown) { return this.svc.checkout(body); }
  @Post('payment/settlement/status') @HttpCode(200)
  settlementStatus(@Body() body: unknown) { return this.svc.settlementStatus(body); }
  @Public()
  @Post('payment/webhook') @HttpCode(200)
  paymentWebhook(@Req() req: Request & { rawBody?: Buffer }) {
    return this.svc.paymentWebhook(req.rawBody, req.headers);
  }

  @Get('license-key')
  async getLicenseKey(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getLicenseKey(); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put('license-key')
  async putLicenseKey(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putLicenseKey(auth, ifMatch, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Post('license-key/test') @HttpCode(200)
  testLicenseKey(@Body() body: unknown) { return this.svc.testLicenseKey(body); }

  @Get('languages')
  listLanguages() { return this.svc.listLanguages(); }
  @Get('languages/:code')
  languagePack(@Param('code') code: string) { return this.svc.languagePack(code); }
  @Post('languages/test') @HttpCode(200)
  testLanguage(@Body() body: unknown) { return this.svc.testLanguage(body); }
  @Post('languages') @HttpCode(200)
  saveLanguage(@Body() body: unknown) { return this.svc.saveLanguage(body); }
  @Put('languages/:code/enabled')
  setLanguageEnabled(@Param('code') code: string, @Body() body: unknown) { return this.svc.setLanguageEnabled(code, body); }
  @Delete('languages/:code')
  wipeLanguage(@Param('code') code: string, @Body() body: unknown) { return this.svc.wipeLanguage(code, body); }
}
