import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * ARC-06 envelope encryption (Master decision 806): every stored secret
 * gets its own random 32-byte DEK; the secret is AES-256-GCM encrypted
 * under that DEK and only the DEK is wrapped by the KEK. The KEK itself
 * never enters the database (see kek-provider.ts): the row carries the
 * wrapped DEK, the ciphertext and metadata (provider, key_id,
 * kek_version) so rotation is a re-wrap of DEKs, never a re-entry of
 * secrets and never a plaintext column.
 */
export interface KekRef {
  provider: string;
  key_id: string;
  kek_version: number;
}

export interface SecretEnvelope {
  v: 3;
  kind: string;
  kek: KekRef;
  /** DEK wrapped by the KEK (base64, or a Vault transit ciphertext). */
  wrapped_dek: string;
  iv: string;
  ct: string;
  tag: string;
}

const PREFIX = 'v3:';
const aad = (kind: string, kek: KekRef): Buffer =>
  Buffer.from(`trust-envelope:v3:${kind}:${kek.provider}:${kek.key_id}:${kek.kek_version}`);

function gcmEncrypt(key: Buffer, plain: Buffer, aadBuf: Buffer): { iv: Buffer; ct: Buffer; tag: Buffer } {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aadBuf);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { iv, ct, tag: cipher.getAuthTag() };
}

function gcmDecrypt(key: Buffer, iv: Buffer, ct: Buffer, tag: Buffer, aadBuf: Buffer): Buffer | null {
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAAD(aadBuf);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    return null;
  }
}

/** Wrap/unwrap one DEK under a raw 32-byte KEK held outside the database. */
export function wrapDekWithKek(kek: Buffer, dek: Buffer, kind: string, ref: KekRef): string {
  if (kek.length !== 32) throw new Error('KEK must be 32 bytes for AES-256-GCM.');
  const { iv, ct, tag } = gcmEncrypt(kek, dek, aad(kind, ref));
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

export function unwrapDekWithKek(kek: Buffer, wrapped: string, kind: string, ref: KekRef): Buffer | null {
  if (kek.length !== 32) return null;
  const raw = Buffer.from(wrapped, 'base64');
  if (raw.length < 12 + 16 + 1) return null;
  const dek = gcmDecrypt(kek, raw.subarray(0, 12), raw.subarray(28), raw.subarray(12, 28), aad(kind, ref));
  return dek && dek.length === 32 ? dek : null;
}

/**
 * Encrypt one secret under a fresh random DEK. `wrapDek` is the KEK
 * provider door (local file / Docker secret / systemd credential /
 * Vault transit); it only ever sees the DEK, never the secret.
 */
export async function encryptSecretEnvelope(
  kind: string,
  plain: string,
  ref: KekRef,
  wrapDek: (dek: Buffer) => Promise<string>,
): Promise<string> {
  const dek = randomBytes(32);
  try {
    const { iv, ct, tag } = gcmEncrypt(dek, Buffer.from(plain, 'utf8'), aad(kind, ref));
    const wrapped = await wrapDek(dek);
    const envelope: SecretEnvelope = {
      v: 3, kind, kek: ref, wrapped_dek: wrapped,
      iv: iv.toString('base64'), ct: ct.toString('base64'), tag: tag.toString('base64'),
    };
    return PREFIX + Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64url');
  } finally {
    dek.fill(0);
  }
}

export function parseSecretEnvelope(stored: string): SecretEnvelope | null {
  if (!stored.startsWith(PREFIX)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(stored.slice(PREFIX.length), 'base64url').toString('utf8')) as SecretEnvelope;
    if (parsed.v !== 3 || typeof parsed.kind !== 'string' || !parsed.kek
      || typeof parsed.wrapped_dek !== 'string' || typeof parsed.iv !== 'string'
      || typeof parsed.ct !== 'string' || typeof parsed.tag !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export const isSecretEnvelope = (stored: string): boolean => parseSecretEnvelope(stored) !== null;

/** Metadata only (name/status/kek_version): safe for API, audit and logs. */
export function envelopeMetadata(stored: string): { kind: string; provider: string; key_id: string; kek_version: number } | null {
  const env = parseSecretEnvelope(stored);
  if (!env) return null;
  return { kind: env.kind, provider: env.kek.provider, key_id: env.kek.key_id, kek_version: env.kek.kek_version };
}

/** Parse, unwrap and hand the DEK to `run`; the DEK buffer is zeroed on every path. */
async function withDek<T>(
  stored: string,
  unwrapDek: (env: SecretEnvelope) => Promise<Buffer | null>,
  run: (env: SecretEnvelope, dek: Buffer) => Promise<T | null>,
): Promise<T | null> {
  const env = parseSecretEnvelope(stored);
  if (!env) return null;
  const dek = await unwrapDek(env);
  if (!dek || dek.length !== 32) return null;
  try {
    return await run(env, dek);
  } finally {
    dek.fill(0);
  }
}

export async function decryptSecretEnvelope(
  stored: string,
  unwrapDek: (env: SecretEnvelope) => Promise<Buffer | null>,
): Promise<string | null> {
  return withDek(stored, unwrapDek, async (env, dek) => {
    const plain = gcmDecrypt(
      dek, Buffer.from(env.iv, 'base64'), Buffer.from(env.ct, 'base64'),
      Buffer.from(env.tag, 'base64'), aad(env.kind, env.kek));
    return plain ? plain.toString('utf8') : null;
  });
}

/**
 * Rotation re-wrap: unwrap the DEK under its recorded KEK version and
 * re-wrap the same DEK under the current KEK. The secret ciphertext is
 * untouched, the plaintext is never materialised, and no secret is
 * re-entered. Returns the new stored envelope, or null when the old
 * KEK cannot unwrap (fail-closed, row left as-is by the caller).
 */
export async function rewrapSecretEnvelope(
  stored: string,
  currentRef: KekRef,
  unwrapDek: (env: SecretEnvelope) => Promise<Buffer | null>,
  wrapDek: (dek: Buffer, ref: KekRef) => Promise<string>,
): Promise<string | null> {
  return withDek(stored, unwrapDek, async (env, dek) => {
    // The ciphertext AAD binds kind+KEK ref, so a re-wrap to a new KEK
    // version must re-encrypt under the same DEK with the new AAD. The
    // plaintext exists only inside this call frame, never stored/logged.
    const plain = gcmDecrypt(
      dek, Buffer.from(env.iv, 'base64'), Buffer.from(env.ct, 'base64'),
      Buffer.from(env.tag, 'base64'), aad(env.kind, env.kek));
    if (!plain) return null;
    const { iv, ct, tag } = gcmEncrypt(dek, plain, aad(env.kind, currentRef));
    plain.fill(0);
    const wrapped = await wrapDek(dek, currentRef);
    const next: SecretEnvelope = {
      v: 3, kind: env.kind, kek: currentRef, wrapped_dek: wrapped,
      iv: iv.toString('base64'), ct: ct.toString('base64'), tag: tag.toString('base64'),
    };
    return PREFIX + Buffer.from(JSON.stringify(next), 'utf8').toString('base64url');
  });
}
