/**
 * Live password strength 0..4 for the meter in every password form (SEC27).
 * Mirror of passwordStrength() in apps/api/src/auth/password.policy.ts — keep the two in step.
 * The server is the enforcement point; this only shows the user where they stand while typing.
 */
export type StrengthLabel = 'very_weak' | 'weak' | 'fair' | 'strong' | 'very_strong';

const COMMON_HINT = /^(password|qwerty|letmein|welcome|admin|iloveyou|monkey|dragon|football|sunshine|princess|superman|trustno1)/i;

export function passwordStrength(password: string, personal: string[] = []): { score: number; label: StrengthLabel } {
  const len = [...password].length;
  if (len === 0) return { score: 0, label: 'very_weak' };
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  let score = 0;
  if (len >= 8) score += 1;
  if (len >= 12) score += 1;
  if (len >= 16 || classes >= 3) score += 1;
  if (len >= 20 || (len >= 14 && classes >= 4)) score += 1;
  const n = password.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (COMMON_HINT.test(n) || /^(.)\1+$/.test(n)) score = Math.min(score, 0);
  const lower = password.toLowerCase();
  if (personal.some((t) => t.length >= 3 && lower.includes(t.toLowerCase()))) score = Math.min(score, 1);
  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwerty|asdf)/i.test(password)) score = Math.min(score, 1);
  score = Math.max(0, Math.min(4, score));
  const label = (['very_weak', 'weak', 'fair', 'strong', 'very_strong'] as const)[score]!;
  return { score, label };
}
