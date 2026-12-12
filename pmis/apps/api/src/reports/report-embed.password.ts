import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** Signed-embed passwords: salted scrypt hash only; plaintext never reaches the database. */
export function hashEmbedPassword(password: string): { hash: string; salt: string } {
  const salt = randomBytes(16).toString('hex');
  return { hash: scryptSync(password, salt, 64).toString('hex'), salt };
}

export function verifyEmbedPassword(password: string, hash: string, salt: string): boolean {
  if (hash.length !== 128 || salt.length !== 32) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}
