import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * C1-17 (migration 10324): signed-embed passwords, pure functions.
 * A password is stored as a salted scrypt hash (hash + salt) — never as
 * plaintext. The database only ever sees the hash; the API hashes the
 * supplied password with the stored salt and passes the hash to the
 * resolve door.
 */

/** scrypt output: 64 bytes, hex-encoded. */
export const PASSWORD_HASH_HEX_LENGTH = 128;
/** Salt: 16 random bytes, hex-encoded. */
export const PASSWORD_SALT_HEX_LENGTH = 32;

export function hashEmbedPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString('hex');
  return { hash: scryptSync(password, salt, 64).toString('hex'), salt };
}

export function verifyEmbedPassword(password: string, hash: string, salt: string): boolean {
  if (hash.length !== PASSWORD_HASH_HEX_LENGTH || salt.length !== PASSWORD_SALT_HEX_LENGTH) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

/** The strength hint shown next to the password field (the server enforces the minimum length only). */
export function passwordStrength(password: string, minLength: number): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (password.length < minLength) issues.push(`at least ${minLength} characters`);
  if (!/[0-9]/.test(password)) issues.push('a digit');
  if (!/[a-zA-Z]/.test(password)) issues.push('a letter');
  return { ok: issues.length === 0, issues };
}
