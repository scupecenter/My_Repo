import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ActivationService } from '../src/settings/activation.service';
import { canonicalJson } from '../src/sales-readiness/signed-license';

/** Activation (12424): license-key test and language-pack test, without a database. */
function svc() {
  return new ActivationService(
    {} as never,
    { requireAdmin: async () => undefined } as never,
    { totpEncKey: '' } as never,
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
  });

  it('tests a language pack and rejects unbalanced placeholders', async () => {
    const ok = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}}' } } });
    expect(ok).toMatchObject({ ok: true, keys: 1 });
    const bad = await svc().testLanguage({ pack: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}' } } });
    expect(bad.ok).toBe(false);
  });
});
