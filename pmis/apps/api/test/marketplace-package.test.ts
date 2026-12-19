import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, parsePackage } from '../src/settings/marketplace.service';

/** Install from file: checksum verification and payload validation, no code execution. */
const fileOf = (pkg: unknown) => {
  const buffer = Buffer.from(JSON.stringify(pkg), 'utf8');
  return { buffer, size: buffer.length };
};
describe('marketplace package file', () => {
  it('accepts a language pack whose checksum matches the canonical payload', () => {
    const payload = { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } };
    const checksum = createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
    const pkg = parsePackage(fileOf({ format: 'sham-package/1', key: 'french', kind: 'language_pack',
      name_en: 'French', version: '1.0.0', payload, checksum }));
    expect(pkg.kind).toBe('language_pack');
    expect(pkg.payload.code).toBe('fr');
  });
  it('refuses a tampered payload', () => {
    const payload = { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } };
    expect(() => parsePackage(fileOf({ format: 'sham-package/1', key: 'french', kind: 'language_pack',
      name_en: 'French', version: '1.0.0', payload, checksum: '0'.repeat(64) }))).toThrow(/checksum/);
  });
});
