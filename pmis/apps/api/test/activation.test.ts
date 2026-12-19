import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ActivationService, amountMinor, languageCompleteness, paymentHostProblem, paypalAmount, settlementStateOf, storedSecretReusable, verifyPaymentWebhook } from '../src/settings/activation.service';
import { LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL } from '../src/settings/language-reference';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { canonicalJson } from '../src/sales-readiness/signed-license';

/** Activation (12424): license-key test and language-pack test, without a database. */
function svc() {
  return new ActivationService(
    {} as never,
    { requireAdmin: async () => undefined } as never,
    { totpEncKey: '' } as never,
    { require: async () => undefined } as never,
  );
}

describe('activation settings', () => {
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
      .rejects.toThrow(/different secret/);
    // A failing connection test saves nothing, so the working secret survives a typo.
    (service as unknown as { probePayment: unknown }).probePayment = async () => ({ ok: false, detail: 'refused' });
    await expect(service.rotatePaymentSecret({} as never, '"7"', { secret: 'new-secret', reason: 'rotate now' }))
      .rejects.toThrow(/not rotated/);
    expect(saves).toBe(0);
    // Passing test: old sealed text discarded, generation advances, secret never returned.
    (service as unknown as { probePayment: unknown }).probePayment = async () => ({ ok: true, detail: 'ok' });
    const dto = await service.rotatePaymentSecret({} as never, '"7"', { secret: 'new-secret', reason: 'rotate now' });
    expect(dto).toMatchObject({ enabled: true, has_secret: true, secret_generation: 4, secret_revoked_at: null, version: 8 });
    expect(typeof dto.secret_rotated_at).toBe('string');
    expect(saved.secret_enc).not.toBe(cur.secret_enc);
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
      .rejects.toThrow(/off/);
    await expect(service.revokePaymentSecret({} as never, '"8"', { confirm: true, reason: 'revoke again' }))
      .rejects.toThrow(/No payment secret/);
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
});
