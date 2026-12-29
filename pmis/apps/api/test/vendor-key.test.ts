import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { readVendorKeyPem } from '../src/settings/vendor-key';

/** The one vendor key in the Activation stored format (license.vendor_key):
 * public_key_enc sealed with AAD license:vendor_key, exactly as the
 * Activation settings write it; no second vendor key in this carrier. */
describe('vendor key (license.vendor_key stored format)', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const config = { totpEncKey: 'a'.repeat(64) } as never;
  const doorFor = (value: Record<string, unknown>) => {
    const queue: unknown[] = [
      [{ ok: true }],
      [{ j: { value, version: 1 } }],
      [{ ok: false }],
    ];
    return { queryRows: async () => queue.shift() } as never;
  };

  it('unseals public_key_enc written by Activation and returns the PEM', async () => {
    const key = parseEncKey('a'.repeat(64))!;
    const enc = encryptSecret(key, 'license:vendor_key', Buffer.from(pem, 'utf8'));
    await expect(readVendorKeyPem(doorFor({ enabled: true, public_key_enc: enc }), config))
      .resolves.toBe(pem.trim());
  });

  it('refuses disabled, wiped and wrong-AAD keys fail-closed', async () => {
    const key = parseEncKey('a'.repeat(64))!;
    const wrongAad = encryptSecret(key, 'marketplace.remote', Buffer.from(pem, 'utf8'));
    await expect(readVendorKeyPem(doorFor({ enabled: false, public_key_enc: wrongAad }), config))
      .resolves.toBeNull();
    await expect(readVendorKeyPem(doorFor({ enabled: true, public_key_enc: '' }), config))
      .resolves.toBeNull();
    await expect(readVendorKeyPem(doorFor({ enabled: true, public_key_enc: wrongAad }), config))
      .resolves.toBeNull();
  });
});
