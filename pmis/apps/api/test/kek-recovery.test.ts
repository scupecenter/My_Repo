import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  exportKekRecoveryShares, kekFingerprint, makeKmsProvider, makeVault,
  recoverKekFromShares,
} from '../src/integrations/framework/secret-vault';

// ARC-12 (decision 806): encrypted KEK recovery copy, Shamir 2-of-3.
// Throwaway keys only; no real KEK exists in this test.
const passes: [string, string, string] = [
  'custodian-one-passphrase', 'custodian-two-passphrase', 'custodian-three-passphrase',
];

describe('ARC-12 KEK recovery (Shamir 2-of-3)', () => {
  it('any 2 shares reconstruct, 1 share and wrong passphrases refuse', () => {
    const kek = randomBytes(32);
    const shares = exportKekRecoveryShares(kek, 'k1', passes);
    expect(shares).toHaveLength(3);
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
      const recovered = recoverKekFromShares([
        { share: shares[i]!, passphrase: passes[i] },
        { share: shares[j]!, passphrase: passes[j] },
      ]);
      expect(recovered.equals(kek)).toBe(true);
      expect(kekFingerprint(recovered)).toBe(kekFingerprint(kek));
    }
    expect(() => recoverKekFromShares([{ share: shares[0]!, passphrase: passes[0] }])).toThrow(/2 of 3/);
    expect(() => recoverKekFromShares([
      { share: shares[0]!, passphrase: passes[0] },
      { share: shares[0]!, passphrase: passes[0] },
    ])).toThrow(/distinct/);
    expect(() => recoverKekFromShares([
      { share: shares[0]!, passphrase: 'wrong-passphrase-here' },
      { share: shares[1]!, passphrase: passes[1] },
    ])).toThrow();
    // Shares carry no plaintext key material.
    expect(shares.join('')).not.toContain(kek.toString('hex'));
    expect(shares.join('')).not.toContain(kek.toString('base64'));
  });

  it('recovered KEK decrypts sealed secrets (drill proof, DB-row shaped)', () => {
    const kek = randomBytes(32);
    const keys = { activeId: 'k1', keys: new Map([['k1', kek]]) };
    const kms = makeKmsProvider(keys);
    // A sealed secret as stored in a database row (connection-key AAD).
    const row = { connection_key: 'erp', envelope: kms.encrypt('erp', 'sealed-secret-value') };
    const shares = kms.exportRecoveryShares(passes);
    const recovered = kms.recoverKek([
      { share: shares[2]!, passphrase: passes[2] },
      { share: shares[0]!, passphrase: passes[0] },
    ]);
    const restoredVault = makeVault({ activeId: 'k1', keys: new Map([['k1', recovered]]) });
    expect(restoredVault.decrypt(row.connection_key, row.envelope)).toBe('sealed-secret-value');
    // A different KEK cannot open the row.
    const wrongVault = makeVault({ activeId: 'k1', keys: new Map([['k1', randomBytes(32)]]) });
    expect(() => wrongVault.decrypt(row.connection_key, row.envelope)).toThrow();
  });
});
