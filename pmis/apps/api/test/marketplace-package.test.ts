import { describe, expect, it } from 'vitest';
import { packageChecksum, parsePackage } from '../src/settings/marketplace.service';

/** Install from file: checksum verification and payload validation, no code execution. */
const fileOf = (pkg: unknown) => {
  const buffer = Buffer.from(JSON.stringify(pkg), 'utf8');
  return { buffer, size: buffer.length };
};
const signed = (over: Record<string, unknown> = {}) => {
  const base = { format: 'sham-package/1', key: 'french', kind: 'language_pack',
    name_en: 'French', version: '1.0.0',
    payload: { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } },
    ...over };
  return { ...base, checksum: packageChecksum(base) };
};
describe('marketplace package file', () => {
  it('accepts a language pack whose checksum covers the whole package', () => {
    const pkg = parsePackage(fileOf(signed()));
    expect(pkg.kind).toBe('language_pack');
    expect(pkg.payload.code).toBe('fr');
  });
  it('refuses a tampered payload', () => {
    const pkg = signed();
    const tampered = { ...pkg, payload: { ...pkg.payload, translations: { 'nav.home': 'Hacked' } } };
    expect(() => parsePackage(fileOf(tampered))).toThrow(/checksum/);
  });
  it('refuses a pack that would replace a built-in language, a dangerous key, or unbalanced placeholders', () => {
    const builtin = signed({ payload: { code: 'ar', name: 'Arabic', dir: 'rtl', translations: { 'nav.home': 'x' } } });
    expect(() => parsePackage(fileOf(builtin))).toThrow(/built in/);
    const proto = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { constructor: 'x' } } });
    expect(() => parsePackage(fileOf(proto))).toThrow(/not allowed/);
    const unbalanced = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}' } } });
    expect(() => parsePackage(fileOf(unbalanced))).toThrow(/Unbalanced/);
  });
  it('refuses tampered metadata even with the original payload', () => {
    const pkg = signed();
    expect(() => parsePackage(fileOf({ ...pkg, version: '9.9.9' }))).toThrow(/checksum/);
    expect(() => parsePackage(fileOf({ ...pkg, key: 'other' }))).toThrow(/checksum/);
    expect(() => parsePackage(fileOf({ ...pkg, name_en: 'Not French' }))).toThrow(/checksum/);
  });
});
