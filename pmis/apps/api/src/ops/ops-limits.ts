/**
 * Operational limits (migration 0402, setting ops.limits): the numbers that used to sit in the code. `limit(key)` is synchronous and reads a process cache that
 * OpsLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read,
 * the default applies, which is the number the code used before. The same defaults are in ops_limits_catalogue() in SQL; a test compares them.
 */
import { readEnvWithFallback } from '../config/env-fallback';

export const OPS_LIMIT_DEFAULTS = {
  'session.idle_hours': 1,
  'session.absolute_hours': 8,
  // SEC27-20261221-03: complete session-cookie and session-lifecycle policy. Encoded modes are rendered as
  // labelled selects/toggles in Settings > Security > Limits; the database catalogue carries the same defaults/ranges.
  'session.cookie_same_site': 0, // 0 Strict, 1 Lax, 2 None (None always forces Secure)
  'session.cookie_secure_required': 1,
  'session.cookie_http_only': 1, // fixed: a session cookie is never readable by page script
  'session.cookie_host_prefix': 1,
  'session.cookie_path_mode': 0, // 0 /, 1 /api (forced to / for __Host-)
  'session.cookie_domain_mode': 0, // fixed host-only: no Domain attribute
  'session.cookie_partitioned': 0,
  'session.cookie_priority': 1, // 0 Low, 1 Medium, 2 High
  'session.cookie_max_age_mode': 0, // 0 absolute, 1 idle, 2 shorter, 3 browser-session cookie
  'session.cookie_clear_legacy': 1,
  'session.remember_enabled': 1,
  'session.remember_default': 0,
  'session.remember_idle_hours': 24,
  'session.remember_absolute_hours': 168,
  'session.remember_require_mfa': 0,
  'session.remember_persistent_cookie': 1,
  'session.max_per_user': 0, // 0 = no concurrent-session cap
  'session.max_per_device': 0,
  'session.concurrent_action': 0, // 0 end oldest excess, 1 reject new, 2 end every other session
  'session.concurrent_count_remembered': 1,
  'session.binding_mode': 1, // 0 off, 1 monitor/audit, 2 enforce
  'session.binding_ip_mode': 1, // 0 off, 1 exact address, 2 subnet (/24 or /64)
  'session.binding_fingerprint_mode': 2, // 0 off, 1 user-agent, 2 user-agent + client hints/language
  'session.binding_mismatch_action': 0, // 0 revoke, 1 step-up challenge, 2 audit only
  'session.binding_update_on_stepup': 1,
  'session.binding_grace_minutes': 0,
  'session.privilege_revoke_mode': 1, // 0 keep, 1 revoke others, 2 revoke all affected sessions
  'session.privilege_clear_stepup': 1,
  'session.privilege_include_grants': 0,
  'session.policy_apply_existing': 1,
  'session.audit_create': 1, // fixed
  'session.audit_end': 1, // fixed
  'session.audit_binding': 1,
  'session.audit_privilege': 1,
  'session.audit_limit': 1,
  'session.audit_detail_level': 1, // 0 basic, 1 full non-secret context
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
  'media.thumbnails_per_minute': 120,
  // 0913 (S-3): the per-person per-minute guard of the heavy routes; 0 = no limit
  'rate.export_per_minute': 10,
  'rate.import_per_minute': 10,
  'rate.search_per_minute': 60,
  'registers.custom_max': 20,
} as const;

export type OpsLimitKey = keyof typeof OPS_LIMIT_DEFAULTS;

let current: Partial<Record<OpsLimitKey, number>> = {};

/** The installer and tests may still set SHAM_IMPORT_MAX_ROWS; it is the default for import.max_rows until an admin saves a value. */
function defaultFor(key: OpsLimitKey): number {
  if (key === 'import.max_rows') {
    const raw = readEnvWithFallback('SHAM_IMPORT_MAX_ROWS', 'PMIS_IMPORT_MAX_ROWS');
    const v = raw === undefined ? NaN : Number(raw);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return OPS_LIMIT_DEFAULTS[key];
}

export function limit(key: OpsLimitKey): number {
  return current[key] ?? defaultFor(key);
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
