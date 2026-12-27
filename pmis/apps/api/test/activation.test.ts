import { createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { Client as PgClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { ActivationService, amountMinor, cardDataField, languageCompleteness, paymentEnvironmentProblem, paymentHostProblem, paymentLimitsProblem, paymentSlotKey, paypalAmount, settlementStateOf, storedSecretReusable, stripeThreeDSecure, verifyPaymentWebhook } from '../src/settings/activation.service';
import { LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL } from '../src/settings/language-reference';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { canonicalJson } from '../src/common/signed-license';
import * as signedLicense from '../src/common/signed-license';

/** Activation (12424): license-key test and language-pack test, without a database. */
function svc() {
  return new ActivationService(
    {} as never,
    { requireAdmin: async () => undefined } as never,
    { totpEncKey: '' } as never,
    { require: async () => undefined } as never,
  );
}
const REFUND_INVOICE_ID = '00000000-0000-4000-8000-000000000033';
type AppliedCall = { invoiceId: unknown; ref: unknown; state: unknown; minor: unknown;
  currency: unknown; source: unknown; eventId: unknown };

/** A paid invoice plus a door that records every payment_settlement_apply call, so the
 * refund paths are exercised end to end (provider answer -> applied settlement) without
 * a database or a network call. The SQL transition itself is proven separately below. */
function refundHarness(provider: string, gatewayRef: string, setting: Record<string, unknown> = {}) {
  const applied: AppliedCall[] = [];
  const calls: string[] = [];
  const invoice = { id: REFUND_INVOICE_ID, record_state: 'approved',
    data: { invoice_state: 'Paid', settlement_state: 'paid', gateway_ref: gatewayRef,
      gateway_amount_minor: 150000, gateway_currency: 'LYD',
      gateway_idempotency_key: 'invoice-test-33' } };
  const door = {
    rawDoorJ: async () => ({ value: { provider, ...setting }, version: 1 }),
    doorJ: async (sql: { strings: string[]; values: unknown[] }) => {
      const text = sql.strings.join('?');
      if (text.includes('payment_settlement_apply')) {
        const [invoiceId, ref, state, minor, currency, source, eventId] = sql.values;
        applied.push({ invoiceId, ref, state, minor, currency, source, eventId });
        return { duplicate: false, settlement_state: state };
      }
      if (text.includes('payment_invoice')) return invoice;
      throw new Error(`unexpected door call: ${text}`);
    },
  };
  const service = new ActivationService(door as never,
    { requireAdmin: async () => undefined } as never,
    { totpEncKey: 'a'.repeat(64) } as never,
    { require: async () => undefined } as never);
  const priv = service as unknown as Record<string, unknown>;
  priv.gatewaySettings = async () => ({ cur: {}, c: { provider,
    base_url: provider === 'paypal' ? 'https://api-m.paypal.com' : 'https://api.stripe.com',
    secret: 'test-secret', currency: 'LYD', status_path: '/status',
    settlement_timeout_minutes: 1440 } });
  priv.paypalToken = async () => 'paypal-token';
  priv.gatewayCall = async (_base: string, path: string) => {
    calls.push(path);
    const reply = (priv.gatewayReply as (p: string) => unknown)(path);
    return { status: 200, ok: true, text: JSON.stringify(reply) };
  };
  return { service, priv, applied, calls };
}

describe('activation settings', () => {
  it('vendor key comes from Settings only: no server-file or environment loader exists (32)', () => {
    expect('loadVendorPublicKey' in signedLicense).toBe(false);
  });
  it('accepts an Ed25519 vendor key and verifies a signed sample license', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const payload = {
      license_id: 'LIC-1', issued_to: 'Acme', edition: 'standard', seat_limit: 10,
      modules: [], issued_at: '2026-12-19T00:00:00Z', expires_at: null, grace_days: 30,
    };
    const signature = sign(null, Buffer.from(canonicalJson(payload), 'utf8'), privateKey).toString('base64');
    const doc = { payload, signature };
    const ok = await svc().testLicenseKey({ public_key_pem: pem, document: doc });
    expect(ok.ok).toBe(true);
    const forged = { payload: { ...payload, issued_to: 'Other' }, signature };
    expect((await svc().testLicenseKey({ public_key_pem: pem, document: forged })).ok).toBe(false);
    expect((await svc().testLicenseKey({ public_key_pem: 'not a key' })).ok).toBe(false);
    const placeholder = await svc().testLicenseKey({ public_key_pem: 'REPLACE_WITH_VENDOR_ED25519_PUBLIC_KEY_PEM' });
    expect(placeholder.ok).toBe(false);
    expect(placeholder.detail).toContain('placeholder');
    const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const privResult = await svc().testLicenseKey({ public_key_pem: priv });
    expect(privResult.ok).toBe(false);
    expect(privResult.detail).toContain('private key');
  });

  it('stores the vendor key sealed only and reads it back unsealed (no server file)', async () => {
    const { publicKey } = generateKeyPairSync('ed25519');
    const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    let stored: Record<string, unknown> = { enabled: false };
    const door = {
      rawDoorJ: async () => ({ value: stored, version: 1 }),
      doorJ: async (sql: { strings: string[]; values: unknown[] }) => {
        const text = sql.strings.join('?');
        if (text.includes('sales_update_trust_settings_state')) return { settings: {} };
        if (text.includes('admin_save_activation_setting')) {
          stored = JSON.parse(String(sql.values[1])) as Record<string, unknown>;
          return { value: stored, version: 2 };
        }
        throw new Error(`unexpected door call: ${text}`);
      },
    };
    const service = new ActivationService(door as never,
      { requireAdmin: async () => undefined } as never,
      { totpEncKey: 'a'.repeat(64) } as never,
      { require: async () => undefined } as never);
    const saved = await service.putLicenseKey({} as never, '"1"',
      { enabled: true, public_key_pem: pem, confirm_replace: true, reason: 'sealed only test' });
    expect(saved.has_key).toBe(true);
    expect('key_file_written' in saved).toBe(false);
    expect(typeof stored.public_key_enc).toBe('string');
    expect(stored.public_key_enc).not.toContain('BEGIN PUBLIC KEY');
    expect(stored.public_key_pem).toBeUndefined();
    // The sealed setting is the only source callers (sales-readiness,
    // code-integrity) read the vendor key from.
    expect(await service.vendorKeyPem()).toBe(pem);
  });

  it('tests a language pack and rejects unbalanced placeholders', async () => {
    // One translated key is a draft only: incomplete against the English reference.
    const draft = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil' } } });
    expect(draft.ok).toBe(false);
    expect(draft.completeness).toMatchObject({ complete: false, total: LANGUAGE_REFERENCE_TOTAL,
      valid: 1, missing_count: LANGUAGE_REFERENCE_TOTAL - 1, error_count: 0 });
    expect(draft.completeness!.missing).toContain('activation.title');
    // A placeholder English does not have on that key is an error, not a translation.
    const wrongVar = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}}' } } });
    expect(wrongVar.ok).toBe(false);
    expect(wrongVar.completeness!.errors).toEqual(['nav.home']);
    const bad = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}' } } });
    expect(bad.ok).toBe(false);
    const dangerous = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { constructor: 'x' } } });
    expect(dangerous.ok).toBe(false);
    for (const code of ['ar', 'ar-EG', 'en', 'en-GB']) {
      const builtIn = await svc().testLanguage({ pack: { code, name: 'Built in', dir: 'ltr',
        translations: { 'nav.home': 'Home' } } });
      expect(builtIn.ok).toBe(false);
    }
    const empty = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': '  ' } } });
    expect(empty.ok).toBe(false);
    const badName = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{na me}}' } } });
    expect(badName.ok).toBe(false);
    const dotted = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.waiting_count': '{{count}} en attente' } } });
    expect(dotted.completeness).toMatchObject({ valid: 1, error_count: 0 });
  });

  it('completeness: a full pack enables, extra keys are reported, empty counts missing', () => {
    const full: Record<string, string> = {};
    for (const key of LANGUAGE_REFERENCE_KEYS) {
      const vars = (LANGUAGE_REFERENCE_PLACEHOLDERS[key] ?? '').split(',').filter(Boolean);
      full[key] = vars.length ? vars.map((v) => `{{${v}}}`).join(' ') + ' texte' : 'texte';
    }
    expect(languageCompleteness(full)).toMatchObject({ complete: true, percent: 100,
      missing_count: 0, error_count: 0, extra_count: 0 });
    expect(languageCompleteness({ ...full, 'zzz.extra': 'x' }))
      .toMatchObject({ complete: true, extra_count: 1, extra: ['zzz.extra'] });
    const holed = { ...full, 'nav.home': '  ' };
    expect(languageCompleteness(holed)).toMatchObject({ complete: false, missing: ['nav.home'] });
  });

  it('saves an incomplete pack as a draft and refuses to enable it', async () => {
    let stored: Record<string, unknown> = { items: [] };
    const door = {
      rawDoorJ: async () => ({ value: stored, version: 3 }),
      doorJ: async (sql: { values: unknown[] }) => {
        stored = JSON.parse(String(sql.values[1])) as Record<string, unknown>;
        return { value: stored, version: 4 };
      },
    };
    const service = new ActivationService(door as never,
      { requireAdmin: async () => undefined } as never, { totpEncKey: '' } as never,
      { require: async () => undefined } as never);
    const pack = { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } };
    const saved = await service.saveLanguage({ pack, enabled: false, reason: 'draft pack' });
    expect(saved.enabled).toBe(false);
    expect(saved.completeness.complete).toBe(false);
    await expect(service.saveLanguage({ pack, enabled: true, reason: 'enable draft' })).rejects.toThrow();
    await expect(service.setLanguageEnabled('fr', { enabled: true, reason: 'enable draft' })).rejects.toThrow();
    const list = await service.listLanguages();
    expect(list.items[0]).toMatchObject({ code: 'fr', enabled: false });
    expect(list.items[0]!.completeness.percent).toBeLessThan(1);
    await expect(service.languagePack('fr')).rejects.toThrow();
  });

  it('sends the sealed secret only to the provider host and formats PayPal amounts by currency', () => {
    expect(paymentHostProblem('stripe', 'https://api.stripe.com')).toBeNull();
    expect(paymentHostProblem('stripe', 'https://collect.example.com')).toMatch(/only sent to/);
    expect(paymentHostProblem('paypal', 'https://api-m.sandbox.paypal.com')).toBeNull();
    expect(paymentHostProblem('paypal', 'https://api.paypal.com.evil.example.com')).toMatch(/only sent to/);
    expect(paymentHostProblem('generic', 'https://pay.example.com')).toBeNull();
    expect(paypalAmount(100, 'USD')).toBe('1.00');
    expect(paypalAmount(100, 'JPY')).toBe('100');
    expect(paypalAmount(1000, 'KWD')).toBe('1.000');
  });

  it('never reuses the sealed secret after a provider or host switch', () => {
    expect(storedSecretReusable('stripe', 'https://api.stripe.com', 'stripe', 'https://api.stripe.com')).toBe(true);
    expect(storedSecretReusable('stripe', '', 'stripe', 'https://api.stripe.com')).toBe(true);
    expect(storedSecretReusable('stripe', 'https://api.stripe.com', 'generic', 'https://collect.example.com')).toBe(false);
    expect(storedSecretReusable('stripe', 'https://api.stripe.com', 'paypal', 'https://api-m.paypal.com')).toBe(false);
    expect(storedSecretReusable('paypal', 'https://api-m.paypal.com', 'paypal', 'https://api-m.sandbox.paypal.com')).toBe(false);
    expect(storedSecretReusable('generic', 'https://pay.example.com', 'generic', 'https://other.example.com')).toBe(false);
    expect(storedSecretReusable('generic', 'https://pay.example.com', 'generic', 'https://pay.example.com')).toBe(true);
  });

  it('wipes every entered gateway value, not only the secret, when cleared while disabled', async () => {
    const cur = { enabled: true, provider: 'generic', base_url: 'https://gw.example.com',
      client_id: 'cid', secret_enc: 'sealed', currency: 'EUR', test_path: '/probe', checkout_path: '/pay' };
    let saved: Record<string, unknown> = {};
    const door = {
      rawDoorJ: async () => ({ value: cur, version: 7 }),
      doorJ: async (sql: { values: unknown[] }) => {
        saved = JSON.parse(String(sql.values[1])) as Record<string, unknown>;
        return { value: saved, version: 8 };
      },
    };
    const service = new ActivationService(
      door as never,
      { requireAdmin: async () => undefined } as never,
      { totpEncKey: '' } as never,
      { require: async () => undefined } as never,
    );
    const dto = await service.putPayment('"7"', { enabled: false, provider: 'generic',
      base_url: 'https://gw.example.com', client_id: 'cid', secret: 'typed-not-saved',
      clear_secret: true, currency: 'EUR', test_path: '/probe', checkout_path: '/pay',
      reason: 'wipe the gateway' });
    expect(saved).toMatchObject({ enabled: false, provider: 'stripe', base_url: 'https://api.stripe.com',
      client_id: '', currency: 'USD', test_path: '/health', checkout_path: '/checkout', secret_enc: '',
      secret_generation: 2 });
    expect(typeof saved.secret_revoked_at).toBe('string');
    expect(dto).toMatchObject({ enabled: false, provider: 'stripe', client_id: '', has_secret: false,
      currency: 'USD', test_path: '/health', checkout_path: '/checkout', version: 8 });
    expect(JSON.stringify(saved)).not.toContain('gw.example.com');
    expect(JSON.stringify(saved)).not.toContain('typed-not-saved');
  });

  it('rotates the sealed payment secret only after a passing test, and revokes it fail-closed', async () => {
    const key = parseEncKey('a'.repeat(64))!;
    const cur: Record<string, unknown> = { enabled: true, provider: 'generic', base_url: 'https://gw.example.com',
      client_id: 'cid', secret_enc: encryptSecret(key, 'payment:gateway', Buffer.from('old-secret')),
      currency: 'EUR', test_path: '/probe', checkout_path: '/pay', secret_generation: 3 };
    let saved: Record<string, unknown> = {}; let saves = 0;
    const door = {
      rawDoorJ: async () => ({ value: cur, version: 7 }),
      doorJ: async (sql: { values: unknown[] }) => {
        saves += 1; saved = JSON.parse(String(sql.values[1])) as Record<string, unknown>;
        Object.assign(cur, saved); return { value: saved, version: 8 };
      },
    };
    const service = new ActivationService(door as never,
      { requireAdmin: async () => undefined } as never,
      { totpEncKey: 'a'.repeat(64) } as never,
      { require: async () => undefined } as never);
    // Same secret is not a rotation; nothing is saved.
    await expect(service.rotatePaymentSecret({} as never, '"7"', { secret: 'old-secret', reason: 'rotate now' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/different secret/) } });
    // A failing connection test saves nothing, so the working secret survives a typo.
    (service as unknown as { probePayment: unknown }).probePayment = async () => ({ ok: false, detail: 'refused' });
    await expect(service.rotatePaymentSecret({} as never, '"7"', { secret: 'new-secret', reason: 'rotate now' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/not rotated/) } });
    expect(saves).toBe(0);
    // Passing test: old sealed text discarded, generation advances, secret never returned.
    (service as unknown as { probePayment: unknown }).probePayment = async () => ({ ok: true, detail: 'ok' });
    const oldEnc = cur.secret_enc;
    const dto = await service.rotatePaymentSecret({} as never, '"7"', { secret: 'new-secret', reason: 'rotate now' });
    expect(dto).toMatchObject({ enabled: true, has_secret: true, secret_generation: 4, secret_revoked_at: null, version: 8 });
    expect(typeof dto.secret_rotated_at).toBe('string');
    expect(saved.secret_enc).not.toBe(oldEnc);
    expect(JSON.stringify(dto)).not.toContain('new-secret');
    expect(JSON.stringify(saved)).not.toContain('new-secret');
    // Revoke needs explicit confirm, then deletes the sealed text and disables the gateway.
    await expect(service.revokePaymentSecret({} as never, '"8"', { confirm: false, reason: 'revoke now' }))
      .rejects.toThrow();
    const revoked = await service.revokePaymentSecret({} as never, '"8"', { confirm: true, reason: 'revoke now' });
    expect(revoked).toMatchObject({ enabled: false, has_secret: false, secret_generation: 5 });
    expect(typeof revoked.secret_revoked_at).toBe('string');
    expect(saved.secret_enc).toBe('');
    // Checkout fails closed after revocation, and a second revoke is refused.
    await expect(service.checkout({ invoice_id: '00000000-0000-4000-8000-000000000001',
      idempotency_key: 'invoice-test-1',
      success_url: 'https://app.example.com/ok', cancel_url: 'https://app.example.com/no', reason: 'pay now' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/off/) } });
    await expect(service.revokePaymentSecret({} as never, '"8"', { confirm: true, reason: 'revoke again' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/No payment secret/) } });
  });

  it('verifies payment webhook signatures and maps settlement states (activation 33)', () => {
    const raw = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const t = String(Math.floor(Date.now() / 1000));
    const stripeSig = createHmac('sha256', 'whsec').update(`${t}.${raw}`).digest('hex');
    expect(verifyPaymentWebhook('stripe', 'whsec', raw,
      { 'stripe-signature': `t=${t},v1=${stripeSig}` })).toBe(true);
    expect(verifyPaymentWebhook('stripe', 'whsec', raw,
      { 'stripe-signature': `t=${t},v1=${'0'.repeat(64)}` })).toBe(false);
    expect(verifyPaymentWebhook('stripe', 'whsec', raw,
      { 'stripe-signature': `t=1000000000,v1=${stripeSig}` })).toBe(false);
    const genericSig = createHmac('sha256', 'whsec').update(raw).digest('hex');
    expect(verifyPaymentWebhook('generic', 'whsec', raw,
      { 'x-payment-signature': `sha256=${genericSig}` })).toBe(true);
    expect(verifyPaymentWebhook('generic', '', raw,
      { 'x-payment-signature': `sha256=${genericSig}` })).toBe(false);
    expect(settlementStateOf('stripe', { payment_status: 'paid' })).toBe('paid');
    expect(settlementStateOf('paypal', { status: 'COMPLETED' })).toBe('paid');
    expect(settlementStateOf('generic', { status: 'failed' })).toBe('failed');
    expect(settlementStateOf('generic', { status: 'whatever' })).toBe('pending');
    expect(settlementStateOf('stripe', { type: 'charge.refunded', status: 'succeeded', refunded: true })).toBe('refunded');
    expect(settlementStateOf('stripe', { type: 'charge.refunded', status: 'succeeded', refunded: false })).toBe('pending');
    expect(settlementStateOf('stripe', { type: 'checkout.session.async_payment_succeeded' })).toBe('paid');
    expect(settlementStateOf('stripe', { type: 'checkout.session.async_payment_succeeded' })).toBe('paid');
    expect(settlementStateOf('stripe', { type: 'checkout.session.async_payment_failed' })).toBe('failed');
    expect(settlementStateOf('stripe', { type: 'payment_intent.canceled' })).toBe('cancelled');
    expect(amountMinor(1500, 'LYD')).toBe(150000);
    expect(amountMinor(1500, 'JPY')).toBe(1500);
    expect(amountMinor(1.5, 'KWD')).toBe(1500);
  });

  it('refuses to store a garbage vendor key while disabled and to wipe a missing language', async () => {
    const emptyDb = { rawDoorJ: async () => ({ value: { items: [] }, version: 0 }),
      doorJ: async () => ({ value: { items: [] }, version: 0 }) };
    const service = new ActivationService(
      emptyDb as never,
      { requireAdmin: async () => undefined } as never,
      { totpEncKey: '' } as never,
      { require: async () => undefined } as never,
    );
    await expect(service.putLicenseKey({} as never, '"0"', { enabled: false, public_key_pem: 'garbage', reason: 'acceptance test' }))
      .rejects.toThrow();
    await expect(service.wipeLanguage('fr', { reason: 'acceptance test' })).rejects.toThrow();
  });

  it('status query: a REFUNDED PayPal capture settles refunded, a partial one stays paid (activation 33)', async () => {
    const full = refundHarness('paypal', 'ORDER-33');
    full.priv.gatewayReply = () => ({ id: 'ORDER-33', status: 'COMPLETED',
      purchase_units: [{ amount: { value: '1500.00', currency_code: 'LYD' },
        payments: { captures: [{ id: 'CAP-1', status: 'REFUNDED',
          amount: { value: '1500.00', currency_code: 'LYD' } }] } }] });
    const refunded = await full.service.settlementStatus(
      { invoice_id: REFUND_INVOICE_ID, reason: 'check refund' });
    expect(full.calls).toEqual(['/v2/checkout/orders/ORDER-33']);
    expect(refunded).toMatchObject({ settlement_state: 'refunded', gateway_ref: 'ORDER-33' });
    expect(full.applied).toEqual([{ invoiceId: REFUND_INVOICE_ID, ref: 'ORDER-33',
      state: 'refunded', minor: 150000, currency: 'LYD', source: 'status_query', eventId: null }]);
    // A partial refund leaves the capture PARTIALLY_REFUNDED and the order COMPLETED:
    // the applied state is paid again, never refunded, so the invoice stays Paid.
    const partial = refundHarness('paypal', 'ORDER-33');
    partial.priv.gatewayReply = () => ({ id: 'ORDER-33', status: 'COMPLETED',
      purchase_units: [{ amount: { value: '1500.00', currency_code: 'LYD' },
        payments: { captures: [{ id: 'CAP-1', status: 'PARTIALLY_REFUNDED',
          amount: { value: '1500.00', currency_code: 'LYD' } }] } }] });
    const kept = await partial.service.settlementStatus(
      { invoice_id: REFUND_INVOICE_ID, reason: 'check refund' });
    expect(kept).toMatchObject({ settlement_state: 'paid' });
    expect(partial.applied[0]).toMatchObject({ state: 'paid', minor: 150000, currency: 'LYD' });
  });

  it('status query: a refunded Stripe latest_charge settles refunded, a partial one stays paid (activation 33)', async () => {
    const session = { id: 'cs_test_33', status: 'complete', payment_status: 'paid',
      amount_total: 150000, currency: 'lyd', payment_intent: 'pi_test_33' };
    const full = refundHarness('stripe', 'cs_test_33');
    full.priv.gatewayReply = (path: string) => path.startsWith('/v1/payment_intents/')
      ? { id: 'pi_test_33', latest_charge: { id: 'ch_test_33', refunded: true, amount_refunded: 150000 } }
      : session;
    const refunded = await full.service.settlementStatus(
      { invoice_id: REFUND_INVOICE_ID, reason: 'check refund' });
    expect(full.calls).toEqual(['/v1/checkout/sessions/cs_test_33',
      '/v1/payment_intents/pi_test_33?expand[]=latest_charge']);
    expect(refunded).toMatchObject({ settlement_state: 'refunded', gateway_ref: 'cs_test_33' });
    expect(full.applied).toEqual([{ invoiceId: REFUND_INVOICE_ID, ref: 'cs_test_33',
      state: 'refunded', minor: 150000, currency: 'LYD', source: 'status_query', eventId: null }]);
    // Partial: the charge is not fully refunded, so the paid session stands as paid.
    const partial = refundHarness('stripe', 'cs_test_33');
    partial.priv.gatewayReply = (path: string) => path.startsWith('/v1/payment_intents/')
      ? { id: 'pi_test_33', latest_charge: { id: 'ch_test_33', refunded: false, amount_refunded: 50000 } }
      : session;
    const kept = await partial.service.settlementStatus(
      { invoice_id: REFUND_INVOICE_ID, reason: 'check refund' });
    expect(kept).toMatchObject({ settlement_state: 'paid' });
    expect(partial.applied[0]).toMatchObject({ state: 'paid', minor: 150000, currency: 'LYD' });
  });

  it('webhook: signed pi_/ch_ events settle against the stored cs_ reference (activation 33)', async () => {
    const key = parseEncKey('a'.repeat(64))!;
    const setting = { webhook_secret_enc: encryptSecret(key, 'payment:webhook', Buffer.from('whsec-test')) };
    const send = async (event: Record<string, unknown>) => {
      const h = refundHarness('stripe', 'cs_test_33', setting);
      const raw = JSON.stringify(event);
      const t = String(Math.floor(Date.now() / 1000));
      const sig = createHmac('sha256', 'whsec-test').update(`${t}.${raw}`).digest('hex');
      const out = await h.service.paymentWebhook(Buffer.from(raw, 'utf8'),
        { 'stripe-signature': `t=${t},v1=${sig}` });
      return { h, out };
    };
    // Full charge refund: the event names ch_, the invoice stores cs_; the signed
    // invoice metadata is the identity and settlement lands on the stored reference.
    const charge = await send({ id: 'evt_refund_33', type: 'charge.refunded',
      data: { object: { id: 'ch_test_33', status: 'succeeded', refunded: true,
        amount_refunded: 150000, currency: 'lyd', metadata: { invoice_id: REFUND_INVOICE_ID } } } });
    expect(charge.out).toMatchObject({ received: true, settlement_state: 'refunded' });
    expect(charge.h.applied).toEqual([{ invoiceId: REFUND_INVOICE_ID, ref: 'cs_test_33',
      state: 'refunded', minor: 150000, currency: 'LYD', source: 'webhook', eventId: 'evt_refund_33' }]);
    // A PaymentIntent event likewise settles on the stored session reference.
    const intent = await send({ id: 'evt_pi_33', type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_test_33', status: 'succeeded', amount_received: 150000,
        currency: 'lyd', metadata: { invoice_id: REFUND_INVOICE_ID } } } });
    expect(intent.h.applied).toEqual([{ invoiceId: REFUND_INVOICE_ID, ref: 'cs_test_33',
      state: 'paid', minor: 150000, currency: 'LYD', source: 'webhook', eventId: 'evt_pi_33' }]);
    // Partial charge refund maps to pending, which the SQL door never lets regress a
    // paid invoice (proven in the SQL test below).
    const partial = await send({ id: 'evt_partial_33', type: 'charge.refunded',
      data: { object: { id: 'ch_test_33', status: 'succeeded', refunded: false,
        amount_refunded: 50000, currency: 'lyd', metadata: { invoice_id: REFUND_INVOICE_ID } } } });
    expect(partial.h.applied[0]).toMatchObject({ ref: 'cs_test_33', state: 'pending' });
  });

  it.skipIf(!process.env.TEST_SUPER_URL)(
    'SQL: paid -> refunded returns invoice_state to Approved only on amount/currency match; partial stays paid (activation 33)',
    async () => {
      const db = new PgClient({ connectionString: process.env.TEST_SUPER_URL });
      await db.connect();
      const id = randomUUID();
      const paidData = { invoice_state: 'Paid', settlement_state: 'paid', gateway_ref: 'cs_sql_33',
        gateway_amount_minor: 150000, gateway_currency: 'LYD', gateway_event_ids: [] };
      const apply = async (state: string, minor: number, currency: string, eventId: string) => {
        const r = await db.query(
          'SELECT payment_settlement_apply($1::uuid, $2::text, $3::text, $4::bigint, $5::text, $6::text, $7::text) AS j',
          [id, 'cs_sql_33', state, minor, currency, 'webhook', eventId]);
        const row = await db.query('SELECT data FROM register_records WHERE id = $1', [id]);
        return { applied: r.rows[0].j as Record<string, unknown>,
          data: row.rows[0].data as Record<string, unknown> };
      };
      const resetPaid = () => db.query(
        'UPDATE register_records SET data = $2::jsonb WHERE id = $1', [id, JSON.stringify(paidData)]);
      try {
        await db.query('BEGIN');
        await db.query(
          `INSERT INTO register_records (id, entity_id, is_current, is_global, register_key, state, data)
           VALUES ($1, $2, true, true, 'invoices', 'approved', $3::jsonb)`,
          [id, randomUUID(), JSON.stringify(paidData)]);
        // Full refund, amount and currency matching the checkout: refunded + Approved.
        const full = await apply('refunded', 150000, 'LYD', 'evt_sql_full');
        expect(full.applied).toMatchObject({ duplicate: false, settlement_state: 'refunded' });
        expect(full.data).toMatchObject({ settlement_state: 'refunded', invoice_state: 'Approved' });
        // Partial refund amount: mismatch becomes an exception the paid guard absorbs.
        await resetPaid();
        const partial = await apply('refunded', 50000, 'LYD', 'evt_sql_partial');
        expect(partial.applied).toMatchObject({ settlement_state: 'paid' });
        expect(partial.data).toMatchObject({ settlement_state: 'paid', invoice_state: 'Paid' });
        // Currency mismatch: likewise never refunds the invoice.
        await resetPaid();
        const wrongCurrency = await apply('refunded', 150000, 'EUR', 'evt_sql_currency');
        expect(wrongCurrency.applied).toMatchObject({ settlement_state: 'paid' });
        expect(wrongCurrency.data).toMatchObject({ settlement_state: 'paid', invoice_state: 'Paid' });
        // The pending a partial charge.refunded maps to never regresses a paid invoice.
        await resetPaid();
        const pending = await apply('pending', 150000, 'LYD', 'evt_sql_pending');
        expect(pending.applied).toMatchObject({ settlement_state: 'paid' });
        expect(pending.data).toMatchObject({ settlement_state: 'paid', invoice_state: 'Paid' });
      } finally {
        await db.query('ROLLBACK').catch(() => undefined);
        await db.end();
      }
    });
});

describe('secure payment SEC27-20261221-01', () => {
  it('separates test and production credentials per gateway', () => {
    expect(paymentSlotKey('stripe', 'test')).toBe('stripe:test');
    expect(paymentEnvironmentProblem('paypal', 'test', 'https://api-m.sandbox.paypal.com')).toBeNull();
    expect(paymentEnvironmentProblem('paypal', 'test', 'https://api-m.paypal.com')).toMatch(/sandbox/);
    expect(paymentEnvironmentProblem('paypal', 'production', 'https://api-m.sandbox.paypal.com')).toMatch(/kept apart/);
    expect(paymentEnvironmentProblem('stripe', 'test', 'https://api.stripe.com', 'sk_live_x')).toMatch(/live key/);
    expect(paymentEnvironmentProblem('stripe', 'production', 'https://api.stripe.com', 'sk_test_x')).toMatch(/test key/);
    expect(paymentEnvironmentProblem('stripe', 'test', 'https://api.stripe.com', 'sk_test_x')).toBeNull();
  });
  it('enforces amount, currency and country limits on the server', () => {
    const limits = { min_amount_minor: 100, max_amount_minor: 100000,
      allowed_currencies: ['LYD', 'USD'], allowed_countries: ['LY'] };
    expect(paymentLimitsProblem(limits, 5000, 'LYD', 'LY')).toBeNull();
    expect(paymentLimitsProblem(limits, 50, 'LYD', 'LY')).toMatch(/minimum/);
    expect(paymentLimitsProblem(limits, 200000, 'LYD', 'LY')).toMatch(/maximum/);
    expect(paymentLimitsProblem(limits, 5000, 'EUR', 'LY')).toMatch(/allowed currency/);
    expect(paymentLimitsProblem(limits, 5000, 'LYD', 'EG')).toMatch(/allowed country/);
    expect(paymentLimitsProblem(limits, 5000, 'LYD', '')).toMatch(/billing country/);
    expect(paymentLimitsProblem({}, 1, 'EUR', '')).toBeNull();
  });
  it('maps the 3D Secure policy and refuses card data fields', () => {
    expect(stripeThreeDSecure('required')).toBe('any');
    expect(stripeThreeDSecure('when_supported')).toBe('automatic');
    expect(stripeThreeDSecure('off')).toBeNull();
    expect(cardDataField({ invoice_id: 'x', card_number: '4242' })).toBe('card_number');
    expect(cardDataField({ nested: { cvv: '123' } })).toBe('nested.cvv');
    expect(cardDataField({ invoice_id: 'x', reason: 'pay' })).toBeNull();
  });
  it('keeps gateways and environments in separate slots with separate secrets', async () => {
    let stored: Record<string, unknown> = {};
    const door = {
      rawDoorJ: async () => ({ value: stored, version: 1 }),
      doorJ: async (sql: { values: unknown[] }) => {
        stored = JSON.parse(String(sql.values[1])) as Record<string, unknown>;
        return { value: stored, version: 2 };
      },
    };
    const service = new ActivationService(door as never,
      { requireAdmin: async () => undefined } as never,
      { totpEncKey: 'a'.repeat(64) } as never,
      { require: async () => undefined } as never);
    const base = { enabled: false, client_id: '', currency: 'USD', test_path: '/health',
      checkout_path: '/checkout', status_path: '/status', reason: 'configure gateway' };
    await service.putPayment('"1"', { ...base, provider: 'stripe', environment: 'test',
      secret: 'sk_test_slotsecret', min_amount_minor: 100, allowed_currencies: ['USD'],
      allowed_countries: ['LY'], three_d_secure: 'required' });
    const dto = await service.putPayment('"2"', { ...base, provider: 'paypal',
      environment: 'production', client_id: 'cid', secret: 'paypal-secret' });
    expect(dto.gateways.map((g) => `${g.provider}:${g.environment}`).sort())
      .toEqual(['paypal:production', 'stripe:test']);
    expect(dto.card_storage).toBe('never');
    expect(JSON.stringify(stored)).not.toContain('sk_test_slotsecret');
    expect(JSON.stringify(stored)).not.toContain('paypal-secret');
    const stripe = dto.gateways.find((g) => g.provider === 'stripe')!;
    expect(stripe).toMatchObject({ environment: 'test', has_secret: true,
      min_amount_minor: 100, allowed_countries: ['LY'], three_d_secure: 'required' });
    // Disabling/wiping one slot leaves the other untouched.
    const after = await service.putPayment('"2"', { ...base, provider: 'stripe',
      environment: 'test', clear_secret: true, reason: 'wipe test slot' });
    expect(after.gateways.map((g) => g.provider)).toEqual(['paypal']);
    // A live key in the test slot is refused and saves nothing.
    await expect(service.putPayment('"2"', { ...base, provider: 'stripe',
      environment: 'test', secret: 'sk_live_wrong', reason: 'wrong env key' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/environment/) } });
    // Card data is refused outright.
    await expect(service.checkout({ invoice_id: REFUND_INVOICE_ID,
      idempotency_key: 'invoice-card-1', card_number: '4242424242424242',
      success_url: 'https://app.example.com/ok', cancel_url: 'https://app.example.com/no',
      reason: 'pay now' })).rejects.toMatchObject({ opts: { detail: expect.stringMatching(/Card data is never/) } });
  });
  it('refunds in full and in part, cancels pending, and refuses invalid actions', async () => {
    const make = (settlement: string) => {
      const actions: unknown[][] = []; const calls: string[] = [];
      const invoice = { id: REFUND_INVOICE_ID, record_state: 'approved',
        data: { invoice_state: 'Paid', settlement_state: settlement,
          gateway_provider: 'stripe', gateway_environment: 'test',
          gateway_ref: 'cs_test_sec27', gateway_amount_minor: 150000,
          gateway_currency: 'LYD', refunded_amount_minor: 0 } };
      const door = {
        rawDoorJ: async () => ({ value: {}, version: 1 }),
        doorJ: async (sql: { strings: string[]; values: unknown[] }) => {
          const text = sql.strings.join('?');
          if (text.includes('payment_action_record')) {
            actions.push(sql.values);
            const amount = Number(sql.values[1] ?? 0);
            return text.includes("'refund'")
              ? { settlement_state: amount >= 150000 ? 'refunded' : 'partially_refunded',
                  refunded_amount_minor: amount }
              : { settlement_state: 'cancelled' };
          }
          if (text.includes('payment_invoice')) return invoice;
          if (text.includes('payment_alert_record')) return { alerted: true };
          throw new Error(`unexpected door call: ${text}`);
        },
      };
      const service = new ActivationService(door as never,
        { requireAdmin: async () => undefined } as never,
        { totpEncKey: 'a'.repeat(64) } as never,
        { require: async () => undefined } as never);
      const priv = service as unknown as Record<string, unknown>;
      priv.gatewaySettings = async () => ({ cur: {}, cfg: {}, c: { provider: 'stripe',
        environment: 'test', base_url: 'https://api.stripe.com', secret: 'sk_test_x',
        currency: 'LYD', refund_path: '/refund', cancel_path: '/cancel' } });
      priv.gatewayCall = async (_b: string, path: string) => {
        calls.push(path);
        return { status: 200, ok: true, text: JSON.stringify(
          path.includes('/checkout/sessions/') && !path.endsWith('/expire')
            ? { id: 'cs_test_sec27', payment_intent: 'pi_test_sec27' }
            : { id: 're_test_sec27', status: 'succeeded' }) };
      };
      return { service, actions, calls };
    };
    const full = make('paid');
    const refunded = await full.service.refundPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, confirm: true, reason: 'customer refund' });
    expect(refunded).toMatchObject({ settlement_state: 'refunded', amount_minor: 150000,
      environment: 'test' });
    expect(full.calls).toEqual(['/v1/checkout/sessions/cs_test_sec27', '/v1/refunds']);
    expect(full.actions[0]).toContain('customer refund');
    const part = make('paid');
    const partial = await part.service.refundPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, amount_minor: 50000, confirm: true,
        reason: 'partial refund' });
    expect(partial).toMatchObject({ settlement_state: 'partially_refunded',
      refunded_amount_minor: 50000 });
    // Over-refund and refund without confirm are refused before any provider call.
    const over = make('paid');
    await expect(over.service.refundPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, amount_minor: 150001, confirm: true,
        reason: 'too much' })).rejects.toMatchObject({ opts: { detail: expect.stringMatching(/remaining/) } });
    expect(over.calls).toEqual([]);
    await expect(over.service.refundPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, confirm: false, reason: 'no confirm' }))
      .rejects.toThrow();
    // Cancel: pending expires at Stripe; paid cannot cancel.
    const pend = make('pending');
    const cancelled = await pend.service.cancelPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, confirm: true, reason: 'buyer backed out' });
    expect(cancelled).toMatchObject({ settlement_state: 'cancelled' });
    expect(pend.calls).toEqual(['/v1/checkout/sessions/cs_test_sec27/expire']);
    const paid = make('paid');
    await expect(paid.service.cancelPayment({} as never,
      { invoice_id: REFUND_INVOICE_ID, confirm: true, reason: 'cancel paid' }))
      .rejects.toMatchObject({ opts: { detail: expect.stringMatching(/refunded instead/) } });
  });
});

describe('meeting voice providers (item 21)', () => {
  it('probes each provider at its own door', async () => {
    const { voiceProbe } = await import('../src/settings/activation.service');
    expect(voiceProbe('openai', 'https://api.openai.com/v1', 'k', '').path).toBe('/models');
    expect(voiceProbe('deepgram', 'https://api.deepgram.com', 'k', '').headers.authorization).toBe('Token k');
    expect(voiceProbe('azure', 'https://api.cognitive.microsofttranslator.com', 'k', 'westeurope')
      .headers['Ocp-Apim-Subscription-Region']).toBe('westeurope');
    expect(voiceProbe('google', 'https://translation.googleapis.com', 'k', '').path).toContain('key=k');
  });
  it('builds transcription and translation calls per provider', async () => {
    const { voiceTranscribeCall, voiceTranscribeText, voiceTranslateCall, voiceTranslateText } =
      await import('../src/settings/activation.service');
    const audio = Buffer.from('audio-bytes');
    const openai = voiceTranscribeCall('openai', 'https://api.openai.com/v1', 'k',
      { audio, mime: 'audio/webm', language: 'ar', model: '', region: '' });
    expect(openai.path).toBe('/audio/transcriptions');
    expect(Buffer.isBuffer(openai.body) && openai.body.includes(audio)).toBe(true);
    expect(voiceTranscribeText('deepgram',
      JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: 'hello' }] }] } }))).toBe('hello');
    const azure = voiceTranslateCall('azure', 'https://api.cognitive.microsofttranslator.com', 'k',
      { text: 'hi', source: 'en', target: 'ar', model: '', region: '' });
    expect(azure.path).toContain('to=ar');
    expect(voiceTranslateText('azure',
      JSON.stringify([{ translations: [{ text: 'مرحبا' }] }]))).toBe('مرحبا');
    expect(() => voiceTranslateCall('deepgram', 'https://api.deepgram.com', 'k',
      { text: 'hi', source: 'en', target: 'ar', model: '', region: '' })).toThrow(/does not translate/);
  });
  it('refuses voice switches that can never work together (item 21)', async () => {
    const { voiceEnableProblem } = await import('../src/settings/activation.service');
    const base = { captions_enabled: true, translation_enabled: true,
      transcription_enabled: true, voiceover_enabled: true,
      provider: 'openai' as const, target_languages: ['en'] };
    expect(voiceEnableProblem(base)).toBeNull();
    expect(voiceEnableProblem({ ...base, provider: 'browser' })).toMatch(/no translation service/);
    expect(voiceEnableProblem({ ...base, provider: 'deepgram' })).toMatch(/no translation service/);
    expect(voiceEnableProblem({ ...base, target_languages: [] })).toMatch(/target language/);
    expect(voiceEnableProblem({ ...base, captions_enabled: false,
      translation_enabled: false, transcription_enabled: false,
      voiceover_enabled: false })).toMatch(/at least one/);
    expect(voiceEnableProblem({ ...base, provider: 'browser',
      translation_enabled: false, target_languages: [] })).toBeNull();
  });
});
