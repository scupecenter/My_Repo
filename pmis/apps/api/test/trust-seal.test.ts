import { describe, expect, it } from 'vitest';
import { createSealVault, noteSealVaultState, openSealedSecret, sealSecret, sealVaultLocked, sealVaultProcessState, unlockSealVault, unwrapSealKeyForHost, wrapSealKeyForHost } from '../src/trust/trust-seal';
import { randomBytes } from 'node:crypto';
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
  it('ARC-06 host_key: seal key unwraps under the host FILE_ENC_KEY with no passphrase', () => {
    const { record, sealKey } = createSealVault('correct horse battery staple');
    const host = randomBytes(32);
    record.unlock_mode = 'host_key';
    record.host_wrapped_key = wrapSealKeyForHost(host, sealKey);
    expect(unwrapSealKeyForHost(host, record)?.equals(sealKey)).toBe(true);
    expect(unwrapSealKeyForHost(randomBytes(32), record)).toBeNull();
    expect(unwrapSealKeyForHost(host, { ...record, host_wrapped_key: undefined })).toBeNull();
  });
  it('ARC-06 process state: locked is visible for health/job pause, unlocked clears it', () => {
    noteSealVaultState({ configured: true, unlocked: false, unlock_mode: 'passphrase' });
    expect(sealVaultLocked()).toBe(true);
    expect(sealVaultProcessState().unlock_mode).toBe('passphrase');
    noteSealVaultState({ configured: true, unlocked: true, unlock_mode: 'host_key' });
    expect(sealVaultLocked()).toBe(false);
    noteSealVaultState({ configured: false, unlocked: false, unlock_mode: 'host_key' });
    expect(sealVaultLocked()).toBe(false);
  });
  it('PKCS#11 uses a shipped library profile or https HSM, never a typed server path', () => {
    expect(pkcs11LibraryFor('softhsm', 'linux')).toContain('libsofthsm2.so');
    expect(resolvePkcs11Target('https://hsm.example.com/pkcs11', {})).toEqual({ kind: 'remote', endpoint: 'https://hsm.example.com/pkcs11' });
    expect(resolvePkcs11Target('local', { library_profile: 'opensc' }).kind).toBe('local');
    expect(() => resolvePkcs11Target('/usr/lib/vendor/libfoo.so', {})).toThrow(/profile|https/);
    expect(() => resolvePkcs11Target('local', {})).toThrow(/profile/);
  });
});
