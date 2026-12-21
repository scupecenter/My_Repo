import { execFile } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  generateAndroidKeystore, inspectKeystore, openSigningKeystore, sealSigningKeystore,
} from '../src/connect-mobile/signing-key';

// Connect Mobile (9732): the one persisted Android signing key. The generator makes a real PKCS#12 keystore
// with openssl and reports the certificate SHA-256 fingerprint and serial; an imported keystore is inspected
// the same way, and the sealed envelope round-trips the keystore, password and alias for persistence.
// Fake placeholder password only. Skipped where openssl is not installed (the generator says so plainly there).

function opensslPresent(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('openssl', ['version'], { shell: false }, (err) => resolve(!err));
  });
}

const base = {
  alias: 'connect-mobile',
  password: 'fake-test-password-123',
  keySizeBits: 2048 as const,
  validityYears: 25,
  commonName: 'Connect Mobile',
};

describe('connect mobile signing key generation', () => {
  it('generates a PKCS#12 keystore with a SHA-256 certificate fingerprint', async () => {
    if (!(await opensslPresent())) return;
    const r = await generateAndroidKeystore(base);
    expect(r.alias).toBe('connect-mobile');
    expect(r.buffer.length).toBeGreaterThan(0);
    // PKCS#12 is a DER SEQUENCE: first byte 0x30.
    expect(r.buffer[0]).toBe(0x30);
    expect(r.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    expect(r.serialNumber).toMatch(/^[0-9A-F]+$/);
  });

  it('inspects an imported keystore back to the same fingerprint, serial and alias', async () => {
    if (!(await opensslPresent())) return;
    const r = await generateAndroidKeystore(base);
    const inspected = await inspectKeystore(r.buffer, base.password);
    expect(inspected.fingerprint).toBe(r.fingerprint);
    expect(inspected.serialNumber).toBe(r.serialNumber);
    expect(inspected.serialNumber).toMatch(/^[0-9A-F]+$/);
    expect(inspected.alias).toBe('connect-mobile');
  });

  it('rejects a wrong import password and a file that is not a keystore', async () => {
    if (!(await opensslPresent())) return;
    const r = await generateAndroidKeystore(base);
    await expect(inspectKeystore(r.buffer, 'wrong-password-99')).rejects.toThrow(/password is wrong/);
    await expect(inspectKeystore(Buffer.from('not a keystore'), base.password))
      .rejects.toThrow(/not a PKCS#12/);
    await expect(inspectKeystore(r.buffer, '')).rejects.toThrow(/1 to 200/);
  });

  it('seals and re-opens the persisted keystore envelope', async () => {
    if (!(await opensslPresent())) return;
    const r = await generateAndroidKeystore(base);
    // Fake 32-byte hex TOTP_ENC_KEY shape only.
    const encKey = '00'.repeat(32);
    const sealed = sealSigningKeystore(encKey, { buffer: r.buffer, password: base.password, alias: r.alias });
    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain(base.password);
    const opened = openSigningKeystore(encKey, sealed);
    expect(opened.buffer.equals(r.buffer)).toBe(true);
    expect(opened.password).toBe(base.password);
    expect(opened.alias).toBe(r.alias);
    expect(() => openSigningKeystore('11'.repeat(32), sealed)).toThrow();
  });

  it('rejects a short password, a bad alias and an unsupported key size or validity', async () => {
    await expect(generateAndroidKeystore({ ...base, password: 'short' })).rejects.toThrow(/12 to 200/);
    await expect(generateAndroidKeystore({ ...base, alias: 'bad alias!' })).rejects.toThrow(/alias/);
    await expect(generateAndroidKeystore({ ...base, alias: '' })).rejects.toThrow(/alias/);
    await expect(generateAndroidKeystore({ ...base, keySizeBits: 1024 as never })).rejects.toThrow(/2048, 3072 or 4096/);
    await expect(generateAndroidKeystore({ ...base, validityYears: 0 })).rejects.toThrow(/1 to 50/);
    await expect(generateAndroidKeystore({ ...base, validityYears: 51 })).rejects.toThrow(/1 to 50/);
  });
});
