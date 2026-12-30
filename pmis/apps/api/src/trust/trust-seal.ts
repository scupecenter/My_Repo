import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

/**
 * Trust seal vault (package 39): the key that seals trust activation secrets
 * is a random 32-byte seal key wrapped under a key derived (scrypt) from a
 * passphrase the System Admin enters on the Settings screen. This is the
 * one vault for trust secrets and the file master key; the database stores
 * only {salt, wrapped_key, fingerprint}. Unlocking keeps the seal key in
 * process memory only, and locking removes it from memory and from the
 * file-key ring. Secrets sealed under any other key are refused.
 * Losing the passphrase means wiping and re-entering the trust secrets —
 * that is the physical remainder no software can remove.
 */
export type SealUnlockMode = 'host_key' | 'kms' | 'passphrase';
export interface SealVaultRecord {
  version: 2;
  salt_b64: string;
  wrapped_key: string;
  fingerprint: string;
  created_at: string;
  /** ARC-06: chosen unlock mode; host_key (default) auto-unlocks at process start. */
  unlock_mode?: SealUnlockMode;
  /** Seal key wrapped by the host FILE_ENC_KEY (host_key mode only). */
  host_wrapped_key?: string;
  /** ARC-06 kms mode: seal key wrapped by the seal_unlock KMS key (base64),
   * the provider reference it was wrapped under, and the KMS credential
   * wrapped by the host key so a restarted process can reach the provider
   * before the vault is open (both factors are needed; neither alone opens). */
  kms_wrapped_key?: string;
  kms_key_ref?: { provider: string; key_id: string; endpoint: string; region?: string; key_version?: number };
  kms_credential_host_wrapped?: string;
}

const AAD_WRAP = Buffer.from('trust-seal-vault-wrap-v2');
const sealAad = (kind: string) => Buffer.from(`trust:${kind}:v2`);

function kek(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}
function gcmSeal(key: Buffer, aad: Buffer, plain: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return `v2:${Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')}`;
}
function gcmOpen(key: Buffer, aad: Buffer, envelope: string): Buffer | null {
  if (!envelope.startsWith('v2:')) return null;
  try {
    const raw = Buffer.from(envelope.slice(3), 'base64url');
    if (raw.length < 12 + 16 + 1) return null;
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(aad);
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
  } catch { return null; }
}

export function sealFingerprint(sealKey: Buffer): string {
  return createHash('sha256').update('trust-seal|').update(sealKey).digest('hex').slice(0, 32);
}

export function createSealVault(passphrase: string): { record: SealVaultRecord; sealKey: Buffer } {
  if (passphrase.length < 12) throw new Error('The seal passphrase must be at least 12 characters.');
  const salt = randomBytes(16);
  const sealKey = randomBytes(32);
  return {
    sealKey,
    record: {
      version: 2,
      salt_b64: salt.toString('base64'),
      wrapped_key: gcmSeal(kek(passphrase, salt), AAD_WRAP, sealKey),
      fingerprint: sealFingerprint(sealKey),
      created_at: new Date().toISOString(),
    },
  };
}

export function unlockSealVault(passphrase: string, record: SealVaultRecord): Buffer | null {
  if (record?.version !== 2 || !record.salt_b64 || !record.wrapped_key) return null;
  const sealKey = gcmOpen(kek(passphrase, Buffer.from(record.salt_b64, 'base64')), AAD_WRAP, record.wrapped_key);
  if (!sealKey || sealKey.length !== 32) return null;
  return sealFingerprint(sealKey) === record.fingerprint ? sealKey : null;
}

export function sealSecret(sealKey: Buffer, kind: string, plain: string): string {
  return gcmSeal(sealKey, sealAad(kind), Buffer.from(plain, 'utf8'));
}
export function openSealedSecret(sealKey: Buffer, kind: string, envelope: string): string | null {
  const plain = gcmOpen(sealKey, sealAad(kind), envelope);
  return plain ? plain.toString('utf8') : null;
}
export const isVaultEnvelope = (envelope: string): boolean => envelope.startsWith('v2:');

/** ARC-06 host_key mode: wrap/unwrap the seal key under the host FILE_ENC_KEY so every
 * process (api and worker) unlocks at start with no human step after a restart. */
export function wrapSealKeyForHost(hostKey: Buffer, sealKey: Buffer): string {
  return gcmSeal(hostKey, Buffer.from('trust-seal-vault-host-wrap-v1'), sealKey);
}
export function unwrapSealKeyForHost(hostKey: Buffer, record: SealVaultRecord): Buffer | null {
  if (!record?.host_wrapped_key) return null;
  const sealKey = gcmOpen(hostKey, Buffer.from('trust-seal-vault-host-wrap-v1'), record.host_wrapped_key);
  if (!sealKey || sealKey.length !== 32) return null;
  return sealFingerprint(sealKey) === record.fingerprint ? sealKey : null;
}

/** ARC-06 process-local seal state, noted by TrustConditionalService on every
 * setup/unlock/lock/auto-unlock and read by the health checks and the durable
 * job loop: a locked vault is a visible word and a pause reason, never a
 * silent failure that burns job attempts. */
export interface SealVaultProcessState {
  configured: boolean;
  unlocked: boolean;
  unlock_mode: SealUnlockMode;
}
let sealProcessState: SealVaultProcessState = { configured: false, unlocked: false, unlock_mode: 'host_key' };
export function noteSealVaultState(state: SealVaultProcessState): void {
  sealProcessState = { ...state };
}
export function sealVaultProcessState(): SealVaultProcessState {
  return { ...sealProcessState };
}
/** True when a configured vault is locked in this process (automation needing sealed secrets must pause). */
export function sealVaultLocked(): boolean {
  return sealProcessState.configured && !sealProcessState.unlocked;
}

/** ARC-06: verify a seal key unwrapped by an external provider (KMS) against
 * the stored fingerprint before it is installed; a wrong key never opens. */
export function verifySealKey(sealKey: Buffer, record: SealVaultRecord): boolean {
  return sealKey.length === 32 && sealFingerprint(sealKey) === record.fingerprint;
}

/** ARC-06 kms mode: the KMS credential at rest is wrapped by the host key,
 * never stored plain and never sealed by the (still locked) seal key. */
export function wrapKmsCredentialForHost(hostKey: Buffer, credential: string): string {
  return gcmSeal(hostKey, Buffer.from('trust-seal-kms-credential-host-wrap-v1'), Buffer.from(credential, 'utf8'));
}
export function unwrapKmsCredentialForHost(hostKey: Buffer, record: SealVaultRecord): string | null {
  if (!record?.kms_credential_host_wrapped) return null;
  const plain = gcmOpen(hostKey, Buffer.from('trust-seal-kms-credential-host-wrap-v1'), record.kms_credential_host_wrapped);
  return plain ? plain.toString('utf8') : null;
}
