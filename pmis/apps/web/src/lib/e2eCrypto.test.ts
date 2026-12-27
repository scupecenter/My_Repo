import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createRecoveryBackup, decryptMessage, encryptMessage, generateChannelKeyBytes, generateDeviceKeys,
  generateIdentityKey, generateRecoveryCode, getChannelKey, getDeviceKey, getIdentityKey, importIdentityKey,
  openRecoveryBackup, storeChannelKey, storeDeviceKey, storeIdentityKey, supportsE2e,
  unwrapChannelKey, verifyDeviceCertificate, wrapChannelKey,
} from './e2eCrypto';

const subtle = webcrypto.subtle as SubtleCrypto;
const THREAD = '11111111-2222-3333-4444-555555555555';

describe('Connect E2E client crypto (PR #3806 profile)', () => {
  it('supports the adopted profile in this runtime', async () => {
    expect(await supportsE2e(subtle)).toBe(true);
  });

  it('identity + device certificate chain verifies, and a foreign identity does not', async () => {
    const me = await generateIdentityKey(subtle);
    const other = await generateIdentityKey(subtle);
    expect(me.publicKey).not.toBe(other.publicKey);
    const dev = await generateDeviceKeys(me.privateKey, subtle);
    expect(await verifyDeviceCertificate(me.publicKey, dev.deviceSigningPublicKey, dev.devicePublicKey, dev.certificate, subtle)).toBe(true);
    expect(await verifyDeviceCertificate(other.publicKey, dev.deviceSigningPublicKey, dev.devicePublicKey, dev.certificate, subtle)).toBe(false);
    expect(await verifyDeviceCertificate(me.publicKey, dev.deviceSigningPublicKey, dev.devicePublicKey, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', subtle)).toBe(false);
  });

  it('wraps a channel key for a device, unwraps it, and the message round-trips under the version', async () => {
    const me = await generateIdentityKey(subtle);
    const dev = await generateDeviceKeys(me.privateKey, subtle);
    const raw = generateChannelKeyBytes();
    const envelope = await wrapChannelKey(raw, dev.devicePublicKey, subtle);
    expect(Object.keys(envelope).sort()).toEqual(['epk', 'nonce', 'wrapped']);
    const opened = await unwrapChannelKey(envelope, dev.devicePrivateKey, subtle);
    expect(opened).toEqual(raw);
    const wire = await encryptMessage(raw, THREAD, 1, 'hello, secret world', subtle);
    expect(wire).not.toContain('hello');
    expect(await decryptMessage(raw, THREAD, 1, wire, subtle)).toBe('hello, secret world');
    // the wrong version, the wrong thread, and a tampered byte all refuse
    await expect(decryptMessage(raw, THREAD, 2, wire, subtle)).rejects.toThrow();
    await expect(decryptMessage(raw, '00000000-0000-0000-0000-000000000000', 1, wire, subtle)).rejects.toThrow();
    const tampered = new Uint8Array(Buffer.from(wire.replaceAll('-', '+').replaceAll('_', '/'), 'base64'));
    tampered[tampered.length - 1] ^= 1;
    const b64 = Buffer.from(tampered).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    await expect(decryptMessage(raw, THREAD, 1, b64, subtle)).rejects.toThrow();
  });

  it('the recovery backup opens only with the right code', async () => {
    const me = await generateIdentityKey(subtle);
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const backup = await createRecoveryBackup(me.privateKey, code, subtle);
    const pkcs8 = await openRecoveryBackup(backup, code, subtle);
    const restored = await importIdentityKey(pkcs8, subtle);
    // the restored key signs, and the signature verifies under the original public key
    const sig = await subtle.sign({ name: 'Ed25519' }, restored, new TextEncoder().encode('prove it'));
    const pub = await subtle.importKey('spki', Buffer.from(me.publicKey.replaceAll('-', '+').replaceAll('_', '/'), 'base64') as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    expect(await subtle.verify({ name: 'Ed25519' }, pub, sig, new TextEncoder().encode('prove it'))).toBe(true);
    await expect(openRecoveryBackup(backup, generateRecoveryCode(), subtle)).rejects.toThrow();
  });

  it('stores private and channel keys on this device only (IndexedDB)', async () => {
    const me = await generateIdentityKey(subtle);
    const dev = await generateDeviceKeys(me.privateKey, subtle);
    await storeIdentityKey(me.privateKey);
    await storeDeviceKey('device-1', dev.devicePrivateKey);
    const raw = generateChannelKeyBytes();
    await storeChannelKey(THREAD, 1, raw);
    expect(await getIdentityKey()).toBeTruthy();
    expect(await getDeviceKey('device-1')).toBeTruthy();
    expect(await getChannelKey(THREAD, 1)).toEqual(raw);
    expect(await getChannelKey(THREAD, 2)).toBeUndefined();
    expect(await getDeviceKey('no-such-device')).toBeUndefined();
  });
});
