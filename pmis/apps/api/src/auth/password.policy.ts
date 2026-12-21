import { createHash, randomInt } from 'node:crypto';
import type { FieldError } from '../common/problem';
import { COMMON_PASSWORDS } from './common-passwords';

/**
 * The fallback defaults (migration 9638): the values the code used before the setting existed, plus the SEC27 defaults
 * (history, common/breached/personal blocking, forced change). The live values live in the `password.policy` setting and
 * are read through PasswordPolicyService.effectivePolicy(); these apply only until the setting is read, and when the
 * database cannot be read.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
/** Have I Been Pwned range endpoint (k-anonymity: only the first 5 hex chars of the SHA-1 ever leave the server). */
export const DEFAULT_BREACHED_ENDPOINT = 'https://api.pwnedpasswords.com/range/';

const COMMON = new Set(COMMON_PASSWORDS);

export interface PolicyContext {
  email?: string | null;
  /** The sign-in name when it differs from the email local part. */
  username?: string | null;
  displayName?: string | null;
  employeeId?: string | null;
  phone?: string | null;
}

/** What a breached-password check does when the range service cannot be reached. */
export type BreachedMode = 'off' | 'fail_open' | 'fail_closed';

/**
 * The password policy an admin sets in Settings > Security > Password policy (migration 9638, SEC27). Complexity and
 * expiry are off by default, so a password that passed before the setting existed still passes until an admin changes it;
 * common, breached and personal-data blocking, history and forced change are on by default (the secure defaults).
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
  /** How many previous passwords may not be reused (0 = only the current one, which is always refused). */
  history_count: number;
  block_common: boolean;
  /** Refuse long ascending/descending and keyboard sequences (SEC27-2). On by default. */
  block_sequential: boolean;
  breached_mode: BreachedMode;
  /** HTTPS range endpoint for the breached check (an internal mirror may be set instead of the public service). */
  breached_endpoint: string;
  block_personal: boolean;
  force_change_first_login: boolean;
  force_change_admin_reset: boolean;
  /** Minimum live-strength score 0..4 a new password must reach (0 = meter only, not enforced). */
  min_strength_score: number;
}

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = {
  min_length: PASSWORD_MIN,
  max_length: PASSWORD_MAX,
  require_uppercase: false,
  require_lowercase: false,
  require_digit: false,
  require_symbol: false,
  expiry_days: null,
  history_count: 5,
  block_common: true,
  block_sequential: true,
  breached_mode: 'fail_open',
  breached_endpoint: DEFAULT_BREACHED_ENDPOINT,
  block_personal: true,
  force_change_first_login: true,
  force_change_admin_reset: true,
  min_strength_score: 0,
};

const asInt = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
const asBool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/** A stored (or partial) policy resolved onto the defaults; an unknown or out-of-range value falls back to the default. */
export function resolvePasswordPolicy(partial: Partial<PasswordPolicy> | null | undefined): PasswordPolicy {
  const d = DEFAULT_PASSWORD_POLICY;
  const min_length = asInt(partial?.min_length, 8, 64, d.min_length);
  let max_length = asInt(partial?.max_length, 16, 256, d.max_length);
  if (max_length <= min_length) max_length = Math.min(256, min_length + 1);
  const expiry_days = typeof partial?.expiry_days === 'number' && Number.isInteger(partial.expiry_days)
    && partial.expiry_days >= 1 && partial.expiry_days <= 3650 ? partial.expiry_days : null;
  const endpoint = typeof partial?.breached_endpoint === 'string' && /^https:\/\/[^\s]{4,300}$/.test(partial.breached_endpoint)
    ? partial.breached_endpoint : d.breached_endpoint;
  return {
    min_length,
    max_length,
    require_uppercase: partial?.require_uppercase === true,
    require_lowercase: partial?.require_lowercase === true,
    require_digit: partial?.require_digit === true,
    require_symbol: partial?.require_symbol === true,
    expiry_days,
    history_count: asInt(partial?.history_count, 0, 12, d.history_count),
    block_common: asBool(partial?.block_common, d.block_common),
    block_sequential: asBool(partial?.block_sequential, d.block_sequential),
    breached_mode: partial?.breached_mode === 'off' || partial?.breached_mode === 'fail_closed' || partial?.breached_mode === 'fail_open'
      ? partial.breached_mode : d.breached_mode,
    breached_endpoint: endpoint,
    block_personal: asBool(partial?.block_personal, d.block_personal),
    force_change_first_login: asBool(partial?.force_change_first_login, d.force_change_first_login),
    force_change_admin_reset: asBool(partial?.force_change_admin_reset, d.force_change_admin_reset),
    min_strength_score: asInt(partial?.min_strength_score, 0, 4, d.min_strength_score),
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

/** Leet folding, so P@ssw0rd and passw0rd123 meet the same common-password list as password123 (SEC27-2). */
const LEET: Record<string, string> = { '@': 'a', '4': 'a', '8': 'b', '3': 'e', '6': 'g', '1': 'i', '!': 'i', '0': 'o', '5': 's', '$': 's', '7': 't', '2': 'z' };
const leetNormalise = (s: string): string => normalise([...s.toLowerCase()].map((c) => LEET[c] ?? c).join(''));

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];

/** A run of 6+ ascending/descending letters or digits, or 6+ keys in a row on the keyboard (SEC27-2). */
export function hasSequentialRun(password: string): boolean {
  const s = password.toLowerCase();
  for (const row of KEYBOARD_ROWS) {
    const rev = [...row].reverse().join('');
    for (let i = 0; i + 6 <= s.length; i++) {
      const part = s.slice(i, i + 6);
      if (/^[a-z0-9]{6}$/.test(part) && (row.includes(part) || rev.includes(part))) return true;
    }
  }
  let up = 1; let down = 1;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    const alnum = /[a-z0-9]/.test(s[i] as string) && /[a-z0-9]/.test(s[i - 1] as string);
    up = alnum && d === 1 ? up + 1 : 1;
    down = alnum && d === -1 ? down + 1 : 1;
    if (up >= 6 || down >= 6) return true;
  }
  return false;
}

/** Personal tokens a password must not contain: email name, username, each name word, employee ID, phone digits. */
function personalTokens(ctx: PolicyContext): { code: string; token: string; digitsOnly?: boolean }[] {
  const out: { code: string; token: string; digitsOnly?: boolean }[] = [];
  const local = ctx.email ? (ctx.email.split('@')[0] ?? '').toLowerCase() : '';
  // The email local part is checked from 3 characters up: a one- or two-letter local part would reject nearly every password.
  if (local.length >= 3) out.push({ code: 'contains_email', token: local });
  const username = (ctx.username ?? '').trim().toLowerCase();
  if (username.length >= 3 && username !== local) out.push({ code: 'contains_username', token: username });
  for (const word of (ctx.displayName ?? '').toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/)) {
    if (word.length >= 3) out.push({ code: 'contains_name', token: word });
  }
  if (ctx.employeeId) out.push({ code: 'contains_employee_id', token: ctx.employeeId });
  if (ctx.phone) {
    const digits = ctx.phone.replace(/\D/g, '');
    if (digits) out.push({ code: 'contains_phone', token: digits, digitsOnly: true });
  }
  return out;
}

const PERSONAL_MESSAGES: Record<string, string> = {
  contains_email: 'The password must not contain your email name.',
  contains_username: 'The password must not contain your username.',
  contains_name: 'The password must not contain your name.',
  contains_employee_id: 'The password must not contain your employee ID.',
  contains_phone: 'The password must not contain your phone number.',
};

/**
 * Live strength 0..4 (the meter in every password form, and the server rule when min_strength_score > 0).
 * Length and class variety raise it; a common password, personal data, one repeated character or a plain
 * sequence cap it. The web mirror is apps/web/src/lib/passwordStrength.ts — keep the two in step.
 */
export function passwordStrength(password: string, ctx: PolicyContext = {}): { score: number; label: 'very_weak' | 'weak' | 'fair' | 'strong' | 'very_strong' } {
  const len = [...password].length;
  if (len === 0) return { score: 0, label: 'very_weak' };
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  let score = 0;
  if (len >= 8) score += 1;
  if (len >= 12) score += 1;
  if (len >= 16 || classes >= 3) score += 1;
  if (len >= 20 || (len >= 14 && classes >= 4)) score += 1;
  const n = normalise(password);
  if (COMMON.has(n) || COMMON.has(leetNormalise(password)) || /^(.)\1+$/.test(n)) score = Math.min(score, 0);
  const lower = password.toLowerCase();
  if (personalTokens(ctx).some((t) => !t.digitsOnly && lower.includes(t.token))) score = Math.min(score, 1);
  if (/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwerty|asdf)/i.test(password)) score = Math.min(score, 1);
  score = Math.max(0, Math.min(4, score));
  const label = (['very_weak', 'weak', 'fair', 'strong', 'very_strong'] as const)[score]!;
  return { score, label };
}

/**
 * The password policy of ADR 0012 section 2 and the contract (POST /auth/local/password).
 * Returns the rules that fail (empty = acceptable). "Not a previous password" and the breached check are
 * asynchronous and are added by PasswordPolicyService.validateNewPassword, who holds the hashes and the network.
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
  if (policy.block_personal) {
    const lower = password.toLowerCase();
    const seen = new Set<string>();
    for (const t of personalTokens(ctx)) {
      const hit = t.digitsOnly ? password.replace(/\D/g, '').includes(t.token) : lower.includes(t.token);
      if (hit && !seen.has(t.code)) {
        seen.add(t.code);
        errors.push({ path, code: t.code, message: PERSONAL_MESSAGES[t.code] });
      }
    }
  }
  const n = normalise(password);
  if (policy.block_common && (COMMON.has(n) || COMMON.has(leetNormalise(password)) || /^(.)\1+$/.test(n))) {
    errors.push({ path, code: 'common_password', message: 'This password is too common.' });
  }
  if (policy.block_sequential && hasSequentialRun(password)) {
    errors.push({ path, code: 'sequential_password', message: 'This password contains a long sequence. Choose something less predictable.' });
  }
  if (policy.min_strength_score > 0 && passwordStrength(password, ctx).score < policy.min_strength_score) {
    errors.push({ path, code: 'weak_strength', message: 'This password is too weak. Make it longer and less predictable.' });
  }
  return errors;
}

/** Documented per-user exceptions (migration 9638): a System Admin grants scopes, with a reason and an expiry; audited. */
export type PasswordExemptionScope = 'complexity' | 'common_breached' | 'personal' | 'history' | 'expiry' | 'strength';
export const PASSWORD_EXEMPTION_SCOPES: readonly PasswordExemptionScope[] = ['complexity', 'common_breached', 'personal', 'history', 'expiry', 'strength'];

const SCOPE_CODES: Record<PasswordExemptionScope, readonly string[]> = {
  complexity: ['require_uppercase', 'require_lowercase', 'require_digit', 'require_symbol'],
  common_breached: ['common_password', 'breached_password', 'sequential_password'],
  personal: ['contains_email', 'contains_username', 'contains_name', 'contains_employee_id', 'contains_phone'],
  history: ['same_as_current', 'reused_password'],
  expiry: [],
  strength: ['weak_strength'],
};

/** Removes the errors an active exemption covers. Length is never exempt. Returns what was removed, for the audit log. */
export function applyPasswordExemptions(errors: FieldError[], scopes: readonly string[]): { errors: FieldError[]; waived: string[] } {
  const waivedCodes = new Set(scopes.flatMap((s) => SCOPE_CODES[s as PasswordExemptionScope] ?? []));
  if (waivedCodes.size === 0) return { errors, waived: [] };
  const waived = errors.filter((e) => waivedCodes.has(e.code)).map((e) => e.code);
  return { errors: errors.filter((e) => !waivedCodes.has(e.code)), waived };
}

/**
 * Breached-password check by k-anonymity: SHA-1 of the candidate, only the first 5 hex characters are sent to the
 * range endpoint, the returned suffix list is matched locally. The password and its full hash never leave the server.
 * 'off' never calls out; a network failure answers by the mode (fail_open allows, fail_closed refuses with
 * breached_check_unavailable so the user is told to retry, never silently accepted).
 */
export async function breachedPasswordError(
  password: string,
  path: string,
  policy: PasswordPolicy,
  fetchFn: typeof fetch = fetch,
): Promise<FieldError | null> {
  if (policy.breached_mode === 'off') return null;
  const sha1 = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const base = policy.breached_endpoint.endsWith('/') ? policy.breached_endpoint : `${policy.breached_endpoint}/`;
    const res = await fetchFn(`${base}${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'Sham-PMIS password policy' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`range service ${res.status}`);
    const text = await res.text();
    for (const line of text.split('\n')) {
      const [s, count] = line.trim().split(':');
      if (s === suffix && Number(count) > 0) {
        return { path, code: 'breached_password', message: 'This password appeared in a known data breach. Choose another.' };
      }
    }
    return null;
  } catch {
    return policy.breached_mode === 'fail_closed'
      ? { path, code: 'breached_check_unavailable', message: 'The breached-password check is unavailable. Try again in a few minutes.' }
      : null;
  }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no 0 O 1 l I
const SYMBOLS = '!#$%&*+?@';
export const TEMP_PASSWORD_LENGTH = 16;

/** 16 characters from an unambiguous alphabet, crypto-random, with at least one upper case, lower case and digit. A policy that
 *  asks for more (a longer minimum, a symbol, a strength floor) is honoured: the password is longer, and the alphabet gains a symbol. */
export function generateTemporaryPassword(ctx: PolicyContext = {}, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): string {
  let length = Math.max(TEMP_PASSWORD_LENGTH, policy.min_length);
  const alphabet = policy.require_symbol ? ALPHABET + SYMBOLS : ALPHABET;
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && attempt % 200 === 0) length += 4; // a strength floor a short random string keeps missing: lengthen
    let out = '';
    for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
    if (/[A-Z]/.test(out) && /[a-z]/.test(out) && /[2-9]/.test(out) && passwordPolicyErrors(out, ctx, '/', policy).length === 0) return out;
  }
}
