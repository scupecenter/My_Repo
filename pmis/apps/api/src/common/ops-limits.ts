/**
 * Operational limits (migration 0402, setting ops.limits): the numbers that used to sit in the code. `limit(key)` is synchronous and reads a process cache that
 * OpsLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read,
 * the default applies, which is the number the code used before. The same defaults are in ops_limits_catalogue() in SQL; a test compares them.
 */
import { readEnvWithFallback } from './env-fallback';

export const OPS_LIMIT_DEFAULTS = {
  'users.return_claims_on_deactivation': 1,
  'session.idle_hours': 8,
  'session.absolute_hours': 12,
  'stepup.seconds': 300,
  'assignments.max_rows': 2000,
  'import.max_rows': 2000,
  'master_import.max_rows': 5000,
  'register_import.max_rows': 5000,
  'prefill.max_rows': 5000,
  'prefill.max_sites': 5000,
  'export.max_rows': 100_000,
  'idempotency.max_entries': 5000,
  'idempotency.retention_hours': 24,
  'login.ip_attempts': 10,
  'login.ip_window_seconds': 900,
  'login.ip_base_seconds': 2,
  'login.ip_max_seconds': 60,
  'login.identifier_attempts': 5,
  // 4005: the account lockout and the short sign-in windows (the sign-in functions read them in SQL; listed here so the defaults test covers them)
  'lockout.failures': 5,
  'lockout.minutes': 15,
  'lockout.known_ip_days': 90,
  'signin.pending_minutes': 5,
  'totp.enrol_minutes': 10,
  // 12310 (SEC27-04): account recovery channels, lifetimes, limits, delay, extra factor and permanent lockout.
  // Every default is the number the code used before (permanent lockout and the extra factor are off until an admin turns them on).
  'recovery.email_enabled': 1,
  'recovery.sms_enabled': 1,
  'recovery.admin_enabled': 1,
  'recovery.link_minutes': 30,
  'recovery.code_minutes': 10,
  'recovery.request_ip_limit': 10,
  'recovery.request_identifier_limit': 3,
  'recovery.request_window_minutes': 60,
  'recovery.confirm_ip_limit': 20,
  'recovery.code_attempts': 5,
  'recovery.delay_base_seconds': 2,
  'recovery.delay_max_seconds': 60,
  'recovery.require_extra_factor': 0,
  'recovery.notify_admin': 1,
  'lockout.permanent_failures': 0,
  'lockout.notify_admin': 1,
  'media.thumbnails_per_minute': 120,
  // 0913 (S-3): the per-person per-minute guard of the heavy routes; 0 = no limit
  'rate.export_per_minute': 10,
  'rate.import_per_minute': 10,
  'rate.search_per_minute': 60,
  'registers.custom_max': 20,
  // 1636 (Settings deep review item 12A): the failed-jobs lookback of the admin alerts strip
  'jobs.alert_lookback_hours': 24,
} as const;

export type OpsLimitKey = keyof typeof OPS_LIMIT_DEFAULTS;

/**
 * Volume limits (architecture item 20): counts of rows/sites/entries/registers
 * an admin may raise without a code ceiling or remove entirely by setting 0
 * (= no limit) in Settings > Security > Limits. Migration 99993 makes the
 * catalogue min 0 / max 1e9 / removable for exactly these keys; every other
 * limit (sessions, step-up, sign-in, rates) keeps its safety range.
 */
export const VOLUME_LIMIT_KEYS = [
  'assignments.max_rows',
  'import.max_rows',
  'master_import.max_rows',
  'register_import.max_rows',
  'prefill.max_rows',
  'prefill.max_sites',
  'export.max_rows',
  'idempotency.max_entries',
  'registers.custom_max',
] as const satisfies readonly OpsLimitKey[];

/** What a removed (0) volume limit reads as in code: effectively unbounded,
 * capped at the PostgreSQL integer maximum so SQL ::int casts never overflow. */
export const UNLIMITED_LIMIT = 2_147_483_647;

export function isVolumeLimitKey(key: string): boolean {
  return (VOLUME_LIMIT_KEYS as readonly string[]).includes(key);
}

let current: Partial<Record<OpsLimitKey, number>> = {};

/** The installer and tests may still set SHAM_IMPORT_MAX_ROWS; it is the default for import.max_rows until an admin saves a value. */
function defaultFor(key: OpsLimitKey): number {
  if (key === 'import.max_rows') {
    const raw = readEnvWithFallback('SHAM_IMPORT_MAX_ROWS', 'PMIS_IMPORT_MAX_ROWS');
    const v = raw === undefined ? Number.NaN : Number(raw);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return OPS_LIMIT_DEFAULTS[key];
}

/** The stored value exactly as set (0 = removed, for volume keys). */
export function rawLimit(key: OpsLimitKey): number {
  return current[key] ?? defaultFor(key);
}

export function limit(key: OpsLimitKey): number {
  const v = rawLimit(key);
  return v === 0 && isVolumeLimitKey(key) ? UNLIMITED_LIMIT : v;
}

/** Replaces the cache with the values the database returned (`explicit` only: a key that was never set keeps the code default, so the environment override still applies). */
export function applyLimits(values: Record<string, unknown>, explicit: string[]): void {
  const next: Partial<Record<OpsLimitKey, number>> = {};
  for (const k of explicit) {
    const v = values[k];
    if ((k as OpsLimitKey) in OPS_LIMIT_DEFAULTS && typeof v === 'number' && Number.isFinite(v)) next[k as OpsLimitKey] = v;
  }
  current = next;
}

export function resetLimits(): void {
  current = {};
}

/** The sign-in rate-limit numbers (migration 0563). The longest wait is never shorter than the first wait, whatever is stored. */
export function loginLimits(): { perIp: number; windowMs: number; baseSeconds: number; maxSeconds: number; perIdentifier: number } {
  const base = limit('login.ip_base_seconds');
  return { perIp: limit('login.ip_attempts'), windowMs: limit('login.ip_window_seconds') * 1000, baseSeconds: base, maxSeconds: Math.max(limit('login.ip_max_seconds'), base), perIdentifier: limit('login.identifier_attempts') };
}

/** The account-recovery and permanent-lockout numbers (migration 12310, SEC27-04). Switches are 1 = on, 0 = off. */
export function recoveryLimits(): {
  emailEnabled: boolean; smsEnabled: boolean; adminEnabled: boolean;
  linkMinutes: number; codeMinutes: number;
  requestPerIp: number; requestPerIdentifier: number; requestWindowMinutes: number; confirmPerIp: number;
  codeAttempts: number; delayBaseSeconds: number; delayMaxSeconds: number;
  requireExtraFactor: boolean; notifyAdmin: boolean;
  permanentFailures: number; lockNotifyAdmin: boolean;
} {
  const base = limit('recovery.delay_base_seconds');
  return {
    emailEnabled: limit('recovery.email_enabled') === 1,
    smsEnabled: limit('recovery.sms_enabled') === 1,
    adminEnabled: limit('recovery.admin_enabled') === 1,
    linkMinutes: limit('recovery.link_minutes'),
    codeMinutes: limit('recovery.code_minutes'),
    requestPerIp: limit('recovery.request_ip_limit'),
    requestPerIdentifier: limit('recovery.request_identifier_limit'),
    requestWindowMinutes: limit('recovery.request_window_minutes'),
    confirmPerIp: limit('recovery.confirm_ip_limit'),
    codeAttempts: limit('recovery.code_attempts'),
    delayBaseSeconds: base,
    delayMaxSeconds: Math.max(limit('recovery.delay_max_seconds'), base),
    requireExtraFactor: limit('recovery.require_extra_factor') === 1,
    notifyAdmin: limit('recovery.notify_admin') === 1,
    permanentFailures: limit('lockout.permanent_failures'),
    lockNotifyAdmin: limit('lockout.notify_admin') === 1,
  };
}
