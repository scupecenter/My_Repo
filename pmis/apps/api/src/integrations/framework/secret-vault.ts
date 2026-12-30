import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { decryptSecret, encryptSecret } from '../../common/totp';
import { integrationEncKeys } from '../../config/enc-keys';
import type { MasterKeys } from '../../config/file-crypto';

/**
 * Generic integration secret vault (migration 9991).
 *
 * One envelope for every connector secret and OAuth token:
 * `v2:<keyId>:v1:<base64url(iv|tag|ciphertext)>` — AES-256-GCM (the existing
 * encryptSecret), the connection key as authenticated data, so a ciphertext
 * copied to another connection does not decrypt. The key ring is the master
 * key ring the deployment already configures (FILE_ENC_KEY active +
 * FILE_ENC_OLD_KEYS kept while rotating): new writes always use the active
 * key, reads accept any key still in the ring, and rotateEnvelope rewraps a
 * stored secret under the active key without the admin re-entering it.
 * Legacy `v1:` envelopes (the ext_integration_settings format, TOTP key) stay
 * readable when a legacy key is supplied, so existing connector secrets can
 * be adopted and then rotated into the vault.
 */
export interface Vault {
  readonly activeKeyId: string;
  encrypt(connectionKey: string, plaintext: string): string;
  decrypt(connectionKey: string, envelope: string): string;
  /** True when the envelope is not under the active key and should be rewrapped. */
  needsRotation(envelope: string): boolean;
  /** Decrypt + re-encrypt under the active key. Throws on a wrong/unknown key. */
  rotate(connectionKey: string, envelope: string): string;
}

const KEY_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export function makeVault(keys: MasterKeys, legacyKey?: Buffer | Buffer[] | null): Vault {
  const active = keys.keys.get(keys.activeId);
  if (!active) throw new Error('The active integration secret key is not configured.');
  const aad = (connectionKey: string) => `intfw:${connectionKey}`;
  const encrypt = (connectionKey: string, plaintext: string): string =>
    `v2:${keys.activeId}:${encryptSecret(active, aad(connectionKey), Buffer.from(plaintext, 'utf8'))}`;
  const decrypt = (connectionKey: string, envelope: string): string => {
    if (envelope.startsWith('v2:')) {
      const rest = envelope.slice(3);
      const i = rest.indexOf(':');
      const keyId = i > 0 ? rest.slice(0, i) : '';
      const key = KEY_ID_RE.test(keyId) ? keys.keys.get(keyId) : undefined;
      if (!key) throw new Error('unknown integration secret key id');
      return decryptSecret(key, aad(connectionKey), rest.slice(i + 1)).toString('utf8');
    }
    if (envelope.startsWith('v1:') && legacyKey) {
      // Legacy ext secret: AAD was `ext:<kind>`; the connection key carries the kind.
      // Every read-only legacy key is tried (dedicated, derived, pre-fix TOTP),
      // so a secret written under any of them stays readable through the one vault.
      const candidates = Array.isArray(legacyKey) ? legacyKey : [legacyKey];
      let lastError: unknown = null;
      for (const candidate of candidates) {
        try { return decryptSecret(candidate, `ext:${connectionKey}`, envelope).toString('utf8'); }
        catch (e) { lastError = e; }
      }
      throw lastError instanceof Error ? lastError : new Error('unknown integration secret envelope');
    }
    throw new Error('unknown integration secret envelope');
  };
  return {
    activeKeyId: keys.activeId,
    encrypt,
    decrypt,
    needsRotation: (envelope) => !envelope.startsWith(`v2:${keys.activeId}:`),
    rotate: (connectionKey, envelope) => encrypt(connectionKey, decrypt(connectionKey, envelope)),
  };
}

/** ARC-12 (Master decision 806): encrypted KEK recovery copy, Shamir 2-of-3.
 * The key-encryption key (the active master key) is split into 3 shares over
 * GF(256); any 2 reconstruct it, 1 share reveals nothing. Each share is
 * exported separately, encrypted under its custodian passphrase
 * (scrypt + AES-256-GCM), so no single file, custodian or database row can
 * recover the KEK. The export is a separate offline copy: it is never stored
 * in the database and never returned by an API. Recovery verifies the KEK
 * SHA-256 fingerprint recorded in every share before the key is used, and
 * the restore drill then proves decryption of a sealed secret with it. */
const GF_EXP = new Uint8Array(512); const GF_LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; const x2 = x << 1; x = (x2 & 0x100 ? x2 ^ 0x11b : x2) ^ x; x &= 0xff; } for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!; }
const gfMul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!);
const gfDiv = (a: number, b: number): number => { if (b === 0) throw new Error('shamir: division by zero'); return a === 0 ? 0 : GF_EXP[(GF_LOG[a]! - GF_LOG[b]! + 255) % 255]!; };

export interface KekRecoveryShare {
  version: 1; kind: 'kek-recovery-share'; key_id: string;
  threshold: 2; shares: 3; index: number; fingerprint: string;
  salt: string; ciphertext: string;
}
export const kekFingerprint = (kek: Buffer): string => createHash('sha256').update(kek).digest('hex');

function shareKey(passphrase: string, salt: Buffer): Buffer {
  if (!passphrase || passphrase.length < 12) throw new Error('custodian passphrase must be at least 12 characters');
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

/** Split + encrypt: returns 3 share JSON documents, one per custodian. */
export function exportKekRecoveryShares(kek: Buffer, keyId: string, passphrases: [string, string, string]): string[] {
  if (kek.length !== 32) throw new Error('KEK must be 32 bytes');
  if (!KEY_ID_RE.test(keyId)) throw new Error('key_id is invalid');
  const coeff = randomBytes(kek.length);
  return [1, 2, 3].map((index) => {
    const y = Buffer.alloc(kek.length);
    for (let i = 0; i < kek.length; i++) y[i] = kek[i]! ^ gfMul(coeff[i]!, index);
    const salt = randomBytes(16); const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', shareKey(passphrases[index - 1]!, salt), iv);
    c.setAAD(Buffer.from(`kek-share:${keyId}:${index}`));
    const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from([index]), y])), c.final()]);
    const share: KekRecoveryShare = {
      version: 1, kind: 'kek-recovery-share', key_id: keyId, threshold: 2, shares: 3,
      index, fingerprint: kekFingerprint(kek), salt: salt.toString('base64url'),
      ciphertext: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url'),
    };
    return JSON.stringify(share, null, 2);
  });
}

/** Reconstruct from any 2 distinct shares; fingerprint must match. */
export function recoverKekFromShares(input: { share: string; passphrase: string }[]): Buffer {
  if (input.length < 2) throw new Error('KEK recovery needs 2 of 3 shares');
  const opened = input.slice(0, 2).map(({ share, passphrase }) => {
    const s = JSON.parse(share) as KekRecoveryShare;
    if (s.kind !== 'kek-recovery-share' || s.threshold !== 2 || s.shares !== 3) throw new Error('not a 2-of-3 KEK recovery share');
    const raw = Buffer.from(s.ciphertext, 'base64url');
    const d = createDecipheriv('aes-256-gcm', shareKey(passphrase, Buffer.from(s.salt, 'base64url')), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(`kek-share:${s.key_id}:${s.index}`));
    d.setAuthTag(raw.subarray(12, 28));
    const plain = Buffer.concat([d.update(raw.subarray(28)), d.final()]);
    if (plain[0] !== s.index) throw new Error('KEK share index mismatch');
    return { s, y: plain.subarray(1) };
  });
  const [a, b] = opened as [{ s: KekRecoveryShare; y: Buffer }, { s: KekRecoveryShare; y: Buffer }];
  if (a.s.index === b.s.index) throw new Error('KEK recovery needs 2 distinct shares');
  if (a.s.key_id !== b.s.key_id || a.s.fingerprint !== b.s.fingerprint) throw new Error('KEK shares belong to different keys');
  const kek = Buffer.alloc(a.y.length);
  for (let i = 0; i < kek.length; i++) {
    // Lagrange at x=0 for points (xa, ya), (xb, yb) over GF(256).
    const la = gfDiv(b.s.index, a.s.index ^ b.s.index);
    const lb = gfDiv(a.s.index, a.s.index ^ b.s.index);
    kek[i] = gfMul(a.y[i]!, la) ^ gfMul(b.y[i]!, lb);
  }
  if (kekFingerprint(kek) !== a.s.fingerprint) throw new Error('recovered KEK fingerprint mismatch: refused');
  return kek;
}

/** KMS provider over the vault: the one door for envelope encryption plus
 * ARC-12 recovery export/restore. No environment fallback lives here; the
 * caller supplies the master key ring from configuration. */
export interface KmsProvider extends Vault {
  exportRecoveryShares(passphrases: [string, string, string]): string[];
  recoverKek(input: { share: string; passphrase: string }[]): Buffer;
}
export function makeKmsProvider(keys: MasterKeys, legacyKey?: Buffer | Buffer[] | null): KmsProvider {
  const vault = makeVault(keys, legacyKey);
  const active = keys.keys.get(keys.activeId)!;
  return {
    ...vault,
    exportRecoveryShares: (passphrases) => exportKekRecoveryShares(active, keys.activeId, passphrases),
    recoverKek: (input) => recoverKekFromShares(input),
  };
}

/**
 * The one vault construction for the whole system: the FILE_ENC master ring
 * seals every new secret, and the integration key family (dedicated
 * INTEGRATION_ENC_KEY first, then the derived and pre-fix read-only keys)
 * reads legacy v1 envelopes. No call site builds its own vault or passes the
 * raw TOTP key as the legacy key.
 */
export function vaultForConfig(config: {
  fileEnc: MasterKeys;
  totpEncKey: string;
  integrationEncKey?: string;
}): Vault {
  const legacy = integrationEncKeys(config.totpEncKey, config.integrationEncKey);
  if (!legacy) throw new Error('vault: malformed encryption key configuration');
  return makeVault(config.fileEnc, legacy);
}

/**
 * The KMS provider for the whole system: the same one vault construction as
 * vaultForConfig (FILE_ENC ring plus the integration legacy key family),
 * with the ARC-12 encrypted Shamir 2-of-3 KEK recovery door on top.
 */
export function kmsProviderForConfig(config: {
  fileEnc: MasterKeys;
  totpEncKey: string;
  integrationEncKey?: string;
}): KmsProvider {
  const legacy = integrationEncKeys(config.totpEncKey, config.integrationEncKey);
  if (!legacy) throw new Error('vault: malformed encryption key configuration');
  return makeKmsProvider(config.fileEnc, legacy);
}
