import { randomInt } from 'node:crypto';
import type { FieldError } from '../common/problem';
import { limit } from '../common/ops-limits';
import { COMMON_PASSWORDS } from './common-passwords';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/** The policy in force (9632, card 17): a System Admin sets it in Settings > Security > Limits
 * (ops.limits, refreshed by OpsLimitsService); until a value is saved the defaults above apply,
 * so nothing changes on upgrade. The longest length never reads below the shortest. */
export interface PasswordPolicy {
  min_length: number;
  max_length: number;
  require_upper: boolean;
  require_lower: boolean;
  require_digit: boolean;
  require_symbol: boolean;
}
export function passwordPolicy(): PasswordPolicy {
  const min = limit('password.min_length');
  return {
    min_length: min,
    max_length: Math.max(limit('password.max_length'), min),
    require_upper: limit('password.require_upper') === 1,
    require_lower: limit('password.require_lower') === 1,
    require_digit: limit('password.require_digit') === 1,
    require_symbol: limit('password.require_symbol') === 1,
  };
}

const COMMON = new Set(COMMON_PASSWORDS);

export interface PolicyContext {
  email?: string | null;
  employeeId?: string | null;
  phone?: string | null;
}

const normalise = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The password policy of ADR 0012 section 2 and the contract (POST /auth/local/password).
 * Returns the rules that fail (empty = acceptable). "Not the current password" is checked by the caller, who holds the hash.
 * The email local part is checked from 3 characters up: a one- or two-letter local part would reject nearly every password.
 */
export function passwordPolicyErrors(password: string, ctx: PolicyContext, path: string): FieldError[] {
  const errors: FieldError[] = [];
  const policy = passwordPolicy();
  const len = [...password].length;
  if (len < policy.min_length) errors.push({ path, code: 'too_short', message: `Use at least ${policy.min_length} characters.` });
  if (len > policy.max_length) errors.push({ path, code: 'too_long', message: `Use at most ${policy.max_length} characters.` });
  if (policy.require_upper && !/[A-Z]/.test(password)) errors.push({ path, code: 'needs_upper', message: 'Use at least one upper-case letter.' });
  if (policy.require_lower && !/[a-z]/.test(password)) errors.push({ path, code: 'needs_lower', message: 'Use at least one lower-case letter.' });
  if (policy.require_digit && !/[0-9]/.test(password)) errors.push({ path, code: 'needs_digit', message: 'Use at least one digit.' });
  if (policy.require_symbol && !/[^A-Za-z0-9]/.test(password)) errors.push({ path, code: 'needs_symbol', message: 'Use at least one symbol.' });

  const lower = password.toLowerCase();
  const local = ctx.email ? (ctx.email.split('@')[0] ?? '').toLowerCase() : '';
  if (local.length >= 3 && lower.includes(local)) {
    errors.push({ path, code: 'contains_email', message: 'The password must not contain your email name.' });
  }
  if (ctx.employeeId && password.includes(ctx.employeeId)) {
    errors.push({ path, code: 'contains_employee_id', message: 'The password must not contain your employee ID.' });
  }
  if (ctx.phone) {
    const digits = ctx.phone.replace(/\D/g, '');
    if (digits && password.replace(/\D/g, '').includes(digits)) {
      errors.push({ path, code: 'contains_phone', message: 'The password must not contain your phone number.' });
    }
  }
  const n = normalise(password);
  if (COMMON.has(n) || /^(.)\1+$/.test(n)) {
    errors.push({ path, code: 'common_password', message: 'This password is too common.' });
  }
  return errors;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no 0 O 1 l I
const SYMBOLS = '!@#$%^&*()-_=+';
const TEMP_PASSWORD_LENGTH = 16;

/** 16 characters (or the configured minimum, when longer) from an unambiguous alphabet, crypto-random,
 * with at least one upper case, lower case and digit, and a symbol when the policy requires one. */
export function generateTemporaryPassword(ctx: PolicyContext = {}): string {
  const policy = passwordPolicy();
  const length = Math.max(TEMP_PASSWORD_LENGTH, policy.min_length);
  const alphabet = policy.require_symbol ? ALPHABET + SYMBOLS : ALPHABET;
  for (;;) {
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
    if (/[A-Z]/.test(out) && /[a-z]/.test(out) && /[2-9]/.test(out) && passwordPolicyErrors(out, ctx, '/').length === 0) return out;
  }
}
