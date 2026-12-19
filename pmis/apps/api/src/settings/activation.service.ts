import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Injectable, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { createPublicKey } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { etagHeader, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { checkWebhookUrl } from '../integrations/outbound.service';
import { isEd25519PublicKeyPem, publicKeyFingerprint, verifySignedLicense } from '../sales-readiness/signed-license';
import { StepUpService } from '../auth/step-up.service';
import { Auth } from '../auth/decorators';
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
  reason,
}).strict();
const paymentTestSchema = paymentSchema.omit({ enabled: true, reason: true });
const checkoutSchema = z.object({
  amount_minor: z.number().int().min(1).max(100_000_000),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional(),
  description: z.string().trim().min(1).max(300),
  success_url: httpsUrl, cancel_url: httpsUrl, reason,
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

type Json = Record<string, any>;
const DEFAULT_BASE: Record<string, string> = { stripe: 'https://api.stripe.com', paypal: 'https://api-m.paypal.com' };
/**
 * The sealed secret is only ever sent to the provider's own host (PayPal sandbox included).
 * A settings editor must not be able to point Stripe/PayPal at another https host and collect
 * the stored secret there; only the generic provider takes an admin-chosen https base URL,
 * and that stays SSRF-checked by checkWebhookUrl before every call.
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
  let host = '';
  try { host = new URL(baseUrl).hostname; } catch { return 'The payment gateway base URL is not a valid URL.'; }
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

/**
 * Activation settings (migration 12424): payment gateway, signed-license vendor key and added
 * languages. The admin enters the values, tests them against the real server, enables or
 * disables them, and wipes the secret or key - no server-environment edit and no extra code.
 * Secrets are sealed (AES-256-GCM, AAD per setting) and never returned.
 */
@Injectable()
export class ActivationService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private async setting(key: string): Promise<{ value: Json; version: number }> {
    const rows = await this.db.tx.$queryRaw<{ j: { value: Json; version: number } }[]>(
      Prisma.sql`SELECT activation_setting_json(${key}::text) AS j`);
    return rows[0]?.j ?? { value: {}, version: 0 };
  }
  private async save(key: string, value: Json, why: string, version: number): Promise<{ value: Json; version: number }> {
    const rows = await this.db.tx.$queryRaw<{ j: { value: Json; version: number } }[]>(Prisma.sql`
      SELECT admin_save_activation_setting(${key}::text, ${JSON.stringify(value)}::jsonb, ${why}::text, ${version}::int) AS j`);
    return rows[0]!.j;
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
      base_url: value.base_url ?? DEFAULT_BASE[value.provider ?? 'stripe'] ?? '',
      client_id: value.client_id ?? '', has_secret: Boolean(value.secret_enc),
      currency: value.currency ?? 'USD', test_path: value.test_path ?? '/health',
      checkout_path: value.checkout_path ?? '/checkout', version,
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
      cur.provider ?? 'stripe', cur.base_url ?? '', b.provider, baseUrl);
    const secret = b.secret ?? (b.clear_secret || !reusable
      ? '' : this.unseal('payment:gateway', cur.secret_enc ?? ''));
    return { ...b, base_url: baseUrl, secret };
  }
  private async probePayment(c: Awaited<ReturnType<ActivationService['paymentCandidate']>>): Promise<{ ok: boolean; detail: string }> {
    if (!c.base_url || !c.secret) return { ok: false, detail: 'Base URL and secret are both needed to test.' };
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) return { ok: false, detail: hostProblem };
    const blocked = await checkWebhookUrl(c.base_url);
    if (blocked) return { ok: false, detail: blocked };
    try {
      let res: Response;
      if (c.provider === 'stripe') {
        res = await fetch(`${c.base_url}/v1/account`, { headers: { Authorization: `Bearer ${c.secret}` }, signal: AbortSignal.timeout(15_000) });
      } else if (c.provider === 'paypal') {
        if (!c.client_id) return { ok: false, detail: 'PayPal needs the client id as well as the secret.' };
        res = await fetch(`${c.base_url}/v1/oauth2/token`, {
          method: 'POST', signal: AbortSignal.timeout(15_000),
          headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=client_credentials',
        });
      } else {
        res = await fetch(`${c.base_url}${c.test_path}`, { headers: { Authorization: `Bearer ${c.secret}` }, signal: AbortSignal.timeout(15_000) });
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
    const reusable = storedSecretReusable(cur.provider ?? 'stripe', cur.base_url ?? '', b.provider, baseUrl);
    const value = {
      enabled: b.enabled, provider: b.provider, base_url: baseUrl,
      client_id: b.client_id, currency: b.currency.toUpperCase(), test_path: b.test_path, checkout_path: b.checkout_path,
      secret_enc: b.clear_secret ? '' : b.secret ? this.seal('payment:gateway', b.secret)
        : reusable ? cur.secret_enc ?? '' : '',
    };
    const saved = await this.save('payment.gateway', value, b.reason, version);
    return this.paymentDto(saved.value, saved.version);
  }
  /** Create a real checkout session/order at the enabled gateway and return its payment URL. */
  async checkout(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(checkoutSchema, raw);
    const cur = (await this.setting('payment.gateway')).value;
    if (cur.enabled !== true) throw problems.badRequest('The payment gateway is off. Enable it in Settings first.');
    const c = await this.paymentCandidate({
      provider: cur.provider ?? 'stripe', base_url: cur.base_url, client_id: cur.client_id ?? '',
      currency: cur.currency ?? 'USD', test_path: cur.test_path ?? '/health', checkout_path: cur.checkout_path ?? '/checkout',
    });
    const hostProblem = paymentHostProblem(c.provider, c.base_url);
    if (hostProblem) throw problems.badRequest(hostProblem);
    const blocked = await checkWebhookUrl(c.base_url);
    if (blocked) throw problems.badRequest(`The payment gateway address was refused: ${blocked}`);
    const currency = (b.currency ?? c.currency).toUpperCase();
    let res: Response;
    if (c.provider === 'stripe') {
      const form = new URLSearchParams({
        mode: 'payment', success_url: b.success_url, cancel_url: b.cancel_url,
        'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(b.amount_minor),
        'line_items[0][price_data][product_data][name]': b.description,
      });
      res = await fetch(`${c.base_url}/v1/checkout/sessions`, {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
      });
    } else if (c.provider === 'paypal') {
      const tokenRes = await fetch(`${c.base_url}/v1/oauth2/token`, {
        method: 'POST', signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.secret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials',
      });
      const token = (await tokenRes.json().catch(() => ({}))) as { access_token?: string };
      if (!tokenRes.ok || !token.access_token) throw problems.badRequest(`PayPal refused the credentials (${tokenRes.status}).`);
      res = await fetch(`${c.base_url}/v2/checkout/orders`, {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ description: b.description,
          amount: { currency_code: currency, value: paypalAmount(b.amount_minor, currency) } }],
          application_context: { return_url: b.success_url, cancel_url: b.cancel_url } }),
      });
    } else {
      res = await fetch(`${c.base_url}${c.checkout_path}`, {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${c.secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount_minor: b.amount_minor, currency, description: b.description,
          success_url: b.success_url, cancel_url: b.cancel_url }),
      });
    }
    const data = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) throw problems.badRequest(`The gateway refused the checkout (${res.status}).`);
    const url = data.url ?? (Array.isArray(data.links) ? data.links.find((l: Json) => l.rel === 'approve')?.href : null);
    if (!url) throw problems.badRequest('The gateway created no payment URL.');
    return { id: data.id ?? null, url, provider: c.provider };
  }

  // ---- Signed-license vendor key (entered in Settings, not a server file) ----
  private licenseDto(value: Json, version: number) {
    let fingerprint: string | null = null;
    if (value.public_key_pem) { try { fingerprint = publicKeyFingerprint(value.public_key_pem); } catch { fingerprint = null; } }
    return { enabled: value.enabled === true, has_key: Boolean(value.public_key_pem), fingerprint, version };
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
    if (b.document !== undefined) {
      try { verifySignedLicense(b.document, b.public_key_pem, ''); }
      catch (e) { return { ok: false, fingerprint, detail: (e as Error).message }; }
      return { ok: true, fingerprint, detail: 'The key is Ed25519 and the sample license verifies against it.' };
    }
    return { ok: true, fingerprint, detail: 'The key is a readable Ed25519 public key.' };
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
    const pem = b.clear_key ? '' : b.public_key_pem || cur.public_key_pem || '';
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
      const trustRows = await this.db.tx.$queryRaw<{ j: { settings?: { trusted_key_fingerprint?: string } } }[]>(
        Prisma.sql`SELECT sales_update_trust_settings_state() AS j`).catch(() => []);
      const trusted = (trustRows[0]?.j.settings?.trusted_key_fingerprint ?? '').trim().toLowerCase();
      if (trusted && trusted !== fingerprint) {
        throw problems.validation([{ path: '/public_key_pem', code: 'key_mismatch',
          message: 'The vendor public key fingerprint does not match the trusted key fingerprint in the signed-update trust settings.' }],
          'The vendor key was not saved: its fingerprint does not match the trusted fingerprint.');
      }
    }
    const changing = pem !== (cur.public_key_pem ?? '') || b.enabled !== (cur.enabled === true);
    if (changing && !b.confirm_replace) {
      const licRows = await this.db.tx.$queryRaw<{ j: { signed?: boolean; signing_key_fingerprint?: string | null; license_id?: string | null } }[]>(
        Prisma.sql`SELECT license_signed_state() AS j`).catch(() => []);
      const lic = licRows[0]?.j;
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
  /** The Settings vendor key while enabled; the sales-readiness import prefers it over the server file. */
  async vendorKeyPem(): Promise<string | null> {
    const s = await this.setting('license.vendor_key');
    return s.value.enabled === true && s.value.public_key_pem ? String(s.value.public_key_pem) : null;
  }

  // ---- Added languages (language packs) ----
  private packs(value: Json): Json[] { return Array.isArray(value.items) ? value.items : []; }
  async listLanguages() {
    const s = await this.setting('i18n.packs');
    return { items: this.packs(s.value).map((p) => ({ code: p.code, name: p.name, dir: p.dir,
      enabled: p.enabled === true, keys: Object.keys(p.translations ?? {}).length })), version: s.version };
  }
  async languagePack(code: string) {
    const s = await this.setting('i18n.packs');
    const pack = this.packs(s.value).find((p) => p.code === code && p.enabled === true);
    if (!pack) throw problems.notFound();
    return { code: pack.code, name: pack.name, dir: pack.dir, translations: pack.translations };
  }
  /** Test a language pack without saving it: shape, key count and placeholder sanity. */
  async testLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const pack = parse(packSchema, (raw as Json)?.pack ?? raw);
    const keys = Object.keys(pack.translations);
    if (pack.code === 'en' || pack.code === 'ar') {
      return { ok: false, detail: 'Arabic and English are built in; an added pack needs another code.', keys: keys.length };
    }
    if (keys.length === 0 || keys.length > 20000) {
      return { ok: false, detail: 'A language pack needs from 1 to 20000 translations.', keys: keys.length };
    }
    const dangerous = keys.filter((k) => k === '__proto__' || k === 'constructor' || k === 'prototype');
    if (dangerous.length) {
      return { ok: false, detail: `Translation keys not allowed: ${dangerous.join(', ')}`, keys: keys.length };
    }
    const bad = keys.filter((k) => (pack.translations[k]!.match(/\{\{/g) ?? []).length !== (pack.translations[k]!.match(/\}\}/g) ?? []).length);
    return bad.length
      ? { ok: false, detail: `Unbalanced {{placeholders}} in: ${bad.slice(0, 5).join(', ')}`, keys: keys.length }
      : { ok: true, detail: `Valid ${pack.name} pack with ${keys.length} translations.`, keys: keys.length };
  }
  async saveLanguage(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(packSaveSchema, raw);
    const result = await this.testLanguage({ pack: b.pack });
    if (!result.ok) throw problems.validation([{ path: '/pack', code: 'invalid', message: result.detail }]);
    const s = await this.setting('i18n.packs');
    const items = [...this.packs(s.value).filter((p) => p.code !== b.pack.code), { ...b.pack, enabled: b.enabled }];
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code: b.pack.code, enabled: b.enabled, version: saved.version };
  }
  async setLanguageEnabled(code: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(z.object({ enabled: z.boolean(), reason }).strict(), raw);
    const s = await this.setting('i18n.packs');
    if (!this.packs(s.value).some((p) => p.code === code)) throw problems.notFound();
    const items = this.packs(s.value).map((p) => p.code === code ? { ...p, enabled: b.enabled } : p);
    const saved = await this.save('i18n.packs', { items }, b.reason, s.version);
    return { code, enabled: b.enabled, version: saved.version };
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
  @Post('payment/checkout') @HttpCode(200)
  checkout(@Body() body: unknown) { return this.svc.checkout(body); }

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
