import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { packageChecksum, parsePackage } from '../src/settings/marketplace.service';
import { canonicalJson } from '../src/sales-readiness/signed-license';

/**
 * Install from file: SHA-256 checksum (integrity) plus a real Ed25519 vendor
 * signature (source authenticity), payload validation, no code execution.
 */
const vendor = generateKeyPairSync('ed25519');
const vendorPublicPem = vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const fileOf = (pkg: unknown) => {
  const buffer = Buffer.from(JSON.stringify(pkg), 'utf8');
  return { buffer, size: buffer.length };
};
const signed = (over: Record<string, unknown> = {}, privateKey: KeyObject = vendor.privateKey) => {
  const base = { format: 'sham-package/1', key: 'french', kind: 'language_pack',
    name_en: 'French', version: '1.0.0',
    payload: { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } },
    ...over };
  const withChecksum = { ...base, checksum: packageChecksum(base) };
  const signature = sign(null, Buffer.from(canonicalJson(withChecksum), 'utf8'), privateKey).toString('base64');
  return { ...withChecksum, signature };
};
const parse = (pkg: unknown, publicKeyPem: string | null = vendorPublicPem) =>
  parsePackage(fileOf(pkg), publicKeyPem);
describe('marketplace package file', () => {
  it('accepts a vendor-signed language pack whose checksum covers the whole package', () => {
    const pkg = parse(signed());
    expect(pkg.kind).toBe('language_pack');
    if (pkg.kind !== 'language_pack') throw new Error('expected a language pack');
    expect(pkg.payload.code).toBe('fr');
  });
  it('refuses a tampered payload', () => {
    const pkg = signed();
    const tampered = { ...pkg, payload: { ...pkg.payload, translations: { 'nav.home': 'Hacked' } } };
    expect(() => parse(tampered)).toThrow(/checksum/);
  });
  it('refuses tampering even when the checksum is recomputed, because the signature no longer verifies', () => {
    const pkg = signed();
    const { signature, checksum: _old, ...rest } = pkg;
    void _old;
    const tampered = { ...rest, payload: { ...pkg.payload, translations: { 'nav.home': 'Hacked' } } };
    const rechecksummed = { ...tampered, checksum: packageChecksum(tampered), signature };
    expect(() => parse(rechecksummed)).toThrow(/signature does not verify/);
  });
  it('refuses an unsigned package and a package signed by another key', () => {
    const { signature: _dropped, ...unsigned } = signed();
    void _dropped;
    expect(() => parse(unsigned)).toThrow(/not valid/);
    const stranger = generateKeyPairSync('ed25519');
    expect(() => parse(signed({}, stranger.privateKey))).toThrow(/signature does not verify/);
  });
  it('refuses a truncated or extended signature (verification is the only gate)', () => {
    const pkg = signed();
    const bytes = Buffer.from(pkg.signature, 'base64');
    const truncated = { ...pkg, signature: bytes.subarray(0, 63).toString('base64') };
    expect(() => parse(truncated)).toThrow(/signature does not verify/);
    const extended = { ...pkg, signature: Buffer.concat([bytes, Buffer.from([0])]).toString('base64') };
    expect(() => parse(extended)).toThrow(/signature does not verify/);
  });
  it('refuses every package while no Settings vendor key is enabled (fail closed)', () => {
    expect(() => parse(signed(), null)).toThrow(/No enabled vendor public key/);
    expect(() => parse(signed(), '-----BEGIN PUBLIC KEY-----\nREPLACE_WITH_VENDOR_KEY\n-----END PUBLIC KEY-----'))
      .toThrow(/No enabled vendor public key/);
    const priv = vendor.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(() => parse(signed(), priv)).toThrow(/No enabled vendor public key/);
  });
  it('refuses tampered metadata even when the checksum is recomputed', () => {
    const pkg = signed();
    const { signature, checksum: _old, ...rest } = pkg;
    void _old;
    const tampered = { ...rest, version: '9.9.9', name_en: 'Not French' };
    const rechecksummed = { ...tampered, checksum: packageChecksum(tampered), signature };
    expect(() => parse(rechecksummed)).toThrow(/signature does not verify/);
  });
  it('refuses a pack that would replace a built-in language, a dangerous key, or unbalanced placeholders', () => {
    const builtin = signed({ payload: { code: 'ar', name: 'Arabic', dir: 'rtl', translations: { 'nav.home': 'x' } } });
    expect(() => parse(builtin)).toThrow(/built in/);
    const proto = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { constructor: 'x' } } });
    expect(() => parse(proto)).toThrow(/not allowed/);
    const unbalanced = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}' } } });
    expect(() => parse(unbalanced)).toThrow(/Unbalanced/);
  });
  it('refuses tampered metadata even with the original payload', () => {
    const pkg = signed();
    expect(() => parse({ ...pkg, version: '9.9.9' })).toThrow(/checksum/);
    expect(() => parse({ ...pkg, key: 'other' })).toThrow(/checksum/);
    expect(() => parse({ ...pkg, name_en: 'Not French' })).toThrow(/checksum/);
  });
});
