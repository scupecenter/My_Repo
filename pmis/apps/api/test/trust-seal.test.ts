import { describe, expect, it } from 'vitest';
import { createSealVault, openSealedSecret, sealSecret, unlockSealVault } from '../src/trust/trust-seal';
import { pkcs11LibraryFor, resolvePkcs11Target } from '../src/trust/kms-adapters';

describe('trust seal vault (screen passphrase, no env key)', () => {
  it('wraps a random seal key under the passphrase and re-seals secrets as v2', () => {
    const { record, sealKey } = createSealVault('correct horse battery staple');
    expect(record.fingerprint).toHaveLength(32);
    expect(unlockSealVault('wrong passphrase here', record)).toBeNull();
    const unlocked = unlockSealVault('correct horse battery staple', record);
    expect(unlocked?.equals(sealKey)).toBe(true);
    const enc = sealSecret(sealKey, 'key_provider', '{"pin":"1234"}');
    expect(enc.startsWith('v2:')).toBe(true);
    expect(openSealedSecret(sealKey, 'key_provider', enc)).toBe('{"pin":"1234"}');
    expect(openSealedSecret(sealKey, 'vendor_keys', enc)).toBeNull();
  });
  it('PKCS#11 uses a shipped library profile or https HSM, never a typed server path', () => {
    expect(pkcs11LibraryFor('softhsm', 'linux')).toContain('libsofthsm2.so');
    expect(resolvePkcs11Target('https://hsm.example.com/pkcs11', {})).toEqual({ kind: 'remote', endpoint: 'https://hsm.example.com/pkcs11' });
    expect(resolvePkcs11Target('local', { library_profile: 'opensc' }).kind).toBe('local');
    expect(() => resolvePkcs11Target('/usr/lib/vendor/libfoo.so', {})).toThrow(/profile|https/);
    expect(() => resolvePkcs11Target('local', {})).toThrow(/profile/);
  });
});
