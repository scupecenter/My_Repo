import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { packageChecksum, parsePackage } from '../src/settings/marketplace.service';
import { ProblemException } from '../src/common/problem';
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
  const base = { format: 'marketplace-package/1', key: 'french', kind: 'language_pack',
    name_en: 'French', version: '1.0.0',
    payload: { code: 'fr', name: 'Français', dir: 'ltr', translations: { 'nav.home': 'Accueil' } },
    ...over };
  const withChecksum = { ...base, checksum: packageChecksum(base) };
  const signature = sign(null, Buffer.from(canonicalJson(withChecksum), 'utf8'), privateKey).toString('base64');
  return { ...withChecksum, signature };
};
const parse = (pkg: unknown, publicKeyPem: string | null = vendorPublicPem) =>
  parsePackage(fileOf(pkg), publicKeyPem);
/** A refusal is a ProblemException whose user-facing detail names the reason. */
const refused = (fn: () => unknown, pattern: RegExp) => {
  let err: unknown;
  try { fn(); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(ProblemException);
  expect((err as ProblemException).opts.detail ?? '').toMatch(pattern);
};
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
    refused(() => parse(tampered), /checksum/);
  });
  it('refuses tampering even when the checksum is recomputed, because the signature no longer verifies', () => {
    const pkg = signed();
    const { signature, checksum: _old, ...rest } = pkg;
    void _old;
    const tampered = { ...rest, payload: { ...pkg.payload, translations: { 'nav.home': 'Hacked' } } };
    const rechecksummed = { ...tampered, checksum: packageChecksum(tampered), signature };
    refused(() => parse(rechecksummed), /signature does not verify/);
  });
  it('refuses an unsigned package and a package signed by another key', () => {
    const { signature: _dropped, ...unsigned } = signed();
    void _dropped;
    refused(() => parse(unsigned), /not valid/);
    const stranger = generateKeyPairSync('ed25519');
    refused(() => parse(signed({}, stranger.privateKey)), /signature does not verify/);
  });
  it('refuses a truncated or extended signature (verification is the only gate)', () => {
    const pkg = signed();
    const bytes = Buffer.from(pkg.signature, 'base64');
    const truncated = { ...pkg, signature: bytes.subarray(0, 63).toString('base64') };
    refused(() => parse(truncated), /signature does not verify/);
    const extended = { ...pkg, signature: Buffer.concat([bytes, Buffer.from([0])]).toString('base64') };
    refused(() => parse(extended), /signature does not verify/);
  });
  it('refuses every package while no Settings vendor key is enabled (fail closed)', () => {
    refused(() => parse(signed(), null), /No enabled vendor public key/);
    refused(() => parse(signed(), '-----BEGIN PUBLIC KEY-----\nREPLACE_WITH_VENDOR_KEY\n-----END PUBLIC KEY-----'),
      /No enabled vendor public key/);
    const priv = vendor.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    refused(() => parse(signed(), priv), /No enabled vendor public key/);
  });
  it('refuses tampered metadata even when the checksum is recomputed', () => {
    const pkg = signed();
    const { signature, checksum: _old, ...rest } = pkg;
    void _old;
    const tampered = { ...rest, version: '9.9.9', name_en: 'Not French' };
    const rechecksummed = { ...tampered, checksum: packageChecksum(tampered), signature };
    refused(() => parse(rechecksummed), /signature does not verify/);
  });
  it('refuses a pack that would replace a built-in language, a dangerous key, or unbalanced placeholders', () => {
    const builtin = signed({ payload: { code: 'ar', name: 'Arabic', dir: 'rtl', translations: { 'nav.home': 'x' } } });
    refused(() => parse(builtin), /built in/);
    const proto = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { constructor: 'x' } } });
    refused(() => parse(proto), /not allowed/);
    const unbalanced = signed({ payload: { code: 'fr', name: 'Français', dir: 'ltr',
      translations: { 'nav.home': 'Accueil {{name}' } } });
    refused(() => parse(unbalanced), /Unbalanced/);
  });
  it('refuses tampered metadata even with the original payload', () => {
    const pkg = signed();
    refused(() => parse({ ...pkg, version: '9.9.9' }), /checksum/);
    refused(() => parse({ ...pkg, key: 'other' }), /checksum/);
    refused(() => parse({ ...pkg, name_en: 'Not French' }), /checksum/);
  });
});
