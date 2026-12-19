import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ActivationService, paymentHostProblem, paypalAmount, storedSecretReusable } from '../src/settings/activation.service';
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
    const ok = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}}' } } });
    expect(ok).toMatchObject({ ok: true, keys: 1 });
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
      translations: { 'nav.home': 'Accueil {{user.name}}' } } });
    expect(dotted.ok).toBe(true);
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
    expect(saved).toEqual({ enabled: false, provider: 'stripe', base_url: 'https://api.stripe.com',
      client_id: '', currency: 'USD', test_path: '/health', checkout_path: '/checkout', secret_enc: '' });
    expect(dto).toMatchObject({ enabled: false, provider: 'stripe', client_id: '', has_secret: false,
      currency: 'USD', test_path: '/health', checkout_path: '/checkout', version: 8 });
    expect(JSON.stringify(saved)).not.toContain('gw.example.com');
    expect(JSON.stringify(saved)).not.toContain('typed-not-saved');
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
