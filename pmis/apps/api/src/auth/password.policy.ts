import { randomInt } from 'node:crypto';
import type { FieldError } from '../common/problem';
import { COMMON_PASSWORDS } from './common-passwords';

/**
 * The fallback defaults (migration 9638): the values the code used before the setting existed. The live values live in the
 * `password.policy` setting and are read through PasswordPolicyService.effectivePolicy(); these apply only until the setting
 * is read, and when the database cannot be read.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const COMMON = new Set(COMMON_PASSWORDS);

export interface PolicyContext {
  email?: string | null;
  employeeId?: string | null;
  phone?: string | null;
}

/**
 * The password policy an admin sets in Settings > Security > Password policy (migration 9638). Complexity and expiry are
 * off by default, so a password that passed before the setting existed still passes until an admin changes it.
 */
export interface PasswordPolicy {
  min_length: number;
  max_length: number;
  require_uppercase: boolean;
  require_lowercase: boolean;
  require_digit: boolean;
  require_symbol: boolean;
  /** Days until a password expires; null = never. */
  expiry_days: number | null;
}

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = {
  min_length: PASSWORD_MIN,
  max_length: PASSWORD_MAX,
  require_uppercase: false,
  require_lowercase: false,
  require_digit: false,
  require_symbol: false,
  expiry_days: null,
};

const asInt = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

/** A stored (or partial) policy resolved onto the defaults; an unknown or out-of-range value falls back to the default. */
export function resolvePasswordPolicy(partial: Partial<PasswordPolicy> | null | undefined): PasswordPolicy {
  const min_length = asInt(partial?.min_length, 8, 64, DEFAULT_PASSWORD_POLICY.min_length);
  let max_length = asInt(partial?.max_length, 16, 256, DEFAULT_PASSWORD_POLICY.max_length);
  if (max_length <= min_length) max_length = Math.min(256, min_length + 1);
  const expiry_days = typeof partial?.expiry_days === 'number' && Number.isInteger(partial.expiry_days)
    && partial.expiry_days >= 1 && partial.expiry_days <= 3650 ? partial.expiry_days : null;
  return {
    min_length,
    max_length,
    require_uppercase: partial?.require_uppercase === true,
    require_lowercase: partial?.require_lowercase === true,
    require_digit: partial?.require_digit === true,
    require_symbol: partial?.require_symbol === true,
    expiry_days,
  };
}

/** Whether a password set at `setAt` is expired under `policy`, and when it expires. Null set date or no expiry = never. */
export function passwordExpiryStatus(setAt: Date | string | null | undefined, policy: PasswordPolicy, now: Date = new Date()): {
  expired: boolean;
  expires_at: Date | null;
  days_left: number | null;
} {
  if (!setAt || policy.expiry_days === null) return { expired: false, expires_at: null, days_left: null };
  const expires_at = new Date(new Date(setAt).getTime() + policy.expiry_days * 86_400_000);
  return {
    expired: expires_at.getTime() < now.getTime(),
    expires_at,
    days_left: Math.max(0, Math.floor((expires_at.getTime() - now.getTime()) / 86_400_000)),
  };
}

const normalise = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The password policy of ADR 0012 section 2 and the contract (POST /auth/local/password).
 * Returns the rules that fail (empty = acceptable). "Not the current password" is checked by the caller, who holds the hash.
 * The email local part is checked from 3 characters up: a one- or two-letter local part would reject nearly every password.
 * The policy is the live setting when the caller passes it; without one the defaults apply.
 */
export function passwordPolicyErrors(password: string, ctx: PolicyContext, path: string, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): FieldError[] {
  const errors: FieldError[] = [];
  const len = [...password].length;
  if (len < policy.min_length) errors.push({ path, code: 'too_short', message: `Use at least ${policy.min_length} characters.` });
  if (len > policy.max_length) errors.push({ path, code: 'too_long', message: `Use at most ${policy.max_length} characters.` });
  if (policy.require_uppercase && !/[A-Z]/.test(password)) {
    errors.push({ path, code: 'require_uppercase', message: 'Use at least one upper-case letter.' });
  }
  if (policy.require_lowercase && !/[a-z]/.test(password)) {
    errors.push({ path, code: 'require_lowercase', message: 'Use at least one lower-case letter.' });
  }
  if (policy.require_digit && !/[0-9]/.test(password)) {
    errors.push({ path, code: 'require_digit', message: 'Use at least one digit.' });
  }
  if (policy.require_symbol && !/[^A-Za-z0-9]/.test(password)) {
    errors.push({ path, code: 'require_symbol', message: 'Use at least one symbol.' });
  }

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
const SYMBOLS = '!#$%&*+?@';
export const TEMP_PASSWORD_LENGTH = 16;

/** 16 characters from an unambiguous alphabet, crypto-random, with at least one upper case, lower case and digit. A policy that
 *  asks for more (a longer minimum, a symbol) is honoured: the password is longer, and the alphabet gains a symbol. */
export function generateTemporaryPassword(ctx: PolicyContext = {}, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): string {
  const length = Math.max(TEMP_PASSWORD_LENGTH, policy.min_length);
  const alphabet = policy.require_symbol ? ALPHABET + SYMBOLS : ALPHABET;
  for (;;) {
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
    if (/[A-Z]/.test(out) && /[a-z]/.test(out) && /[2-9]/.test(out) && passwordPolicyErrors(out, ctx, '/', policy).length === 0) return out;
  }
}
