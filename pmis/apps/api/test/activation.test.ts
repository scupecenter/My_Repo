import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ActivationService, languageCompleteness } from '../src/settings/activation.service';
import { LANGUAGE_REFERENCE_KEYS, LANGUAGE_REFERENCE_PLACEHOLDERS, LANGUAGE_REFERENCE_TOTAL } from '../src/settings/language-reference';
import { decryptSecret, encryptSecret, parseEncKey } from '../src/common/totp';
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
    expect(await service.vendorKeyPem()).toBe(pem.trim()); // save schema trims the PEM
    // New seals are not under the TOTP key itself.
    expect(() => decryptSecret(parseEncKey('a'.repeat(64))!, 'license:vendor_key',
      String(stored.public_key_enc))).toThrow();
    // A value sealed before the change (TOTP key, same public_key_enc format
    // and AAD) still reads back, so the stored vendor-key format is unchanged.
    stored = { enabled: true, public_key_enc: encryptSecret(
      parseEncKey('a'.repeat(64))!, 'license:vendor_key', Buffer.from(pem)) };
    expect(await service.vendorKeyPem()).toBe(pem); // legacy seal reads back byte-exact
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
