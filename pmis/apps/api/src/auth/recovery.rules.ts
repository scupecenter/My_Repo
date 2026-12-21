import { createHmac } from 'node:crypto';

/** SEC27-04 (migration 12310): the pure rules of account recovery. No database, no clock. */
export type RecoveryChannel = 'email' | 'sms' | 'admin';

/** Same normalisation as the sign-in box: an email in lower case, a phone without spaces. */
export function normaliseRecoveryIdentifier(s: string): string {
  const t = s.trim();
  return t.includes('@') ? t.toLowerCase() : t.replace(/[\s()-]/g, '');
}

export function isRecoveryCode(s: string): boolean {
  return /^[0-9]{6}$/.test(s);
}

/**
 * Only this keyed hash of a 6-digit code is stored. It is bound to the normalised identifier the code was
 * issued for, so a leaked hash cannot be brute-forced over the million codes without the server key, and a
 * code issued for one account never matches another. The code itself is never stored or logged.
 */
export function recoveryCodeHash(key: Buffer, identifier: string, code: string): string {
  return createHmac('sha256', key).update(`recovery-code:${normaliseRecoveryIdentifier(identifier)}:${code}`).digest('hex');
}

/** Progressive delay after failed recovery attempts: base, doubling per failure, capped at max. */
export function progressiveDelaySeconds(failures: number, baseSeconds: number, maxSeconds: number): number {
  if (failures <= 0) return 0;
  const cap = Math.max(maxSeconds, 0);
  return Math.min(cap, baseSeconds * 2 ** Math.min(30, failures - 1));
}
