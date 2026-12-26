import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, parseEncKey } from '../src/common/totp';
import { integrationEncKeys } from '../src/integrations/external-integrations.service';

// TEST2-09 (B09): integration secrets never sit under the TOTP key itself.
const TOTP = '11'.repeat(32);
const DEDICATED = '22'.repeat(32);

describe('integrationEncKeys', () => {
  it('without a dedicated key the active key is derived, not the TOTP key', () => {
    const keys = integrationEncKeys(TOTP)!;
    expect(keys).toHaveLength(2);
    expect(keys[0]!.equals(parseEncKey(TOTP)!)).toBe(false);
    // The pre-fix TOTP key stays only as the last, read-only fallback.
    expect(keys[1]!.equals(parseEncKey(TOTP)!)).toBe(true);
  });

  it('with a dedicated key it is active, derived and TOTP are read-only fallbacks', () => {
    const keys = integrationEncKeys(TOTP, DEDICATED)!;
    expect(keys).toHaveLength(3);
    expect(keys[0]!.equals(parseEncKey(DEDICATED)!)).toBe(true);
    expect(keys[2]!.equals(parseEncKey(TOTP)!)).toBe(true);
  });

  it('a secret written under the active key does not decrypt under the TOTP key', () => {
    const [active] = integrationEncKeys(TOTP)!;
    const envelope = encryptSecret(active!, 'ext:scim', Buffer.from('s3cret', 'utf8'));
    expect(decryptSecret(active!, 'ext:scim', envelope).toString('utf8')).toBe('s3cret');
    expect(() => decryptSecret(parseEncKey(TOTP)!, 'ext:scim', envelope)).toThrow();
  });

  it('a pre-fix row (encrypted under the TOTP key) still reads through the fallback', () => {
    const envelope = encryptSecret(parseEncKey(TOTP)!, 'ext:erp', Buffer.from('old-secret', 'utf8'));
    const keys = integrationEncKeys(TOTP, DEDICATED)!;
    const read = keys.map((k) => {
      try {
        return decryptSecret(k, 'ext:erp', envelope).toString('utf8');
      } catch {
        return null;
      }
    });
    expect(read).toEqual([null, null, 'old-secret']);
  });

  it('malformed configured keys are refused', () => {
    expect(integrationEncKeys('not-a-key')).toBeNull();
    expect(integrationEncKeys(TOTP, 'not-a-key')).toBeNull();
  });
});
