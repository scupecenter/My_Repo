import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { limit } from '../ops/ops-limits';

export type SameSiteMode = 'strict' | 'lax' | 'none';
export type CookiePriority = 'low' | 'medium' | 'high';
export type BindingMode = 'off' | 'monitor' | 'enforce';
export type BindingMismatchAction = 'revoke' | 'step_up' | 'audit_only';
export type ConcurrentAction = 'evict_oldest' | 'reject_new' | 'revoke_others';
export type PrivilegeRevokeMode = 'keep' | 'others' | 'all';

export interface SessionPolicy {
  idleHours: number;
  absoluteHours: number;
  cookieSameSite: SameSiteMode;
  cookieSecureRequired: boolean;
  cookieHttpOnly: true;
  cookieHostPrefix: boolean;
  cookiePathMode: 0 | 1;
  cookieDomainMode: 0;
  cookiePartitioned: boolean;
  cookiePriority: CookiePriority;
  cookieMaxAgeMode: 0 | 1 | 2 | 3;
  cookieClearLegacy: boolean;
  rememberEnabled: boolean;
  rememberDefault: boolean;
  rememberIdleHours: number;
  rememberAbsoluteHours: number;
  rememberRequireMfa: boolean;
  rememberPersistentCookie: boolean;
  maxPerUser: number;
  maxPerDevice: number;
  concurrentAction: ConcurrentAction;
  concurrentCountRemembered: boolean;
  bindingMode: BindingMode;
  bindingIpMode: 0 | 1 | 2;
  bindingFingerprintMode: 0 | 1 | 2;
  bindingMismatchAction: BindingMismatchAction;
  bindingUpdateOnStepup: boolean;
  bindingGraceMinutes: number;
  privilegeRevokeMode: PrivilegeRevokeMode;
  privilegeClearStepup: boolean;
  privilegeIncludeGrants: boolean;
  policyApplyExisting: boolean;
  auditCreate: true;
  auditEnd: true;
  auditBinding: boolean;
  auditPrivilege: boolean;
  auditLimit: boolean;
  auditDetailLevel: 0 | 1;
}

const bool = (v: number): boolean => v !== 0;
const mode = <T extends number>(v: number, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly number[]).includes(v) ? (v as T) : fallback;

/** The effective SEC27 session policy from Settings > Security > Limits (cached by OpsLimitsService). */
export function sessionPolicy(): SessionPolicy {
  return {
    idleHours: limit('session.idle_hours'),
    absoluteHours: limit('session.absolute_hours'),
    cookieSameSite: (['strict', 'lax', 'none'] as const)[mode(limit('session.cookie_same_site'), [0, 1, 2], 0)]!,
    cookieSecureRequired: bool(limit('session.cookie_secure_required')),
    cookieHttpOnly: true,
    cookieHostPrefix: bool(limit('session.cookie_host_prefix')),
    cookiePathMode: mode(limit('session.cookie_path_mode'), [0, 1], 0),
    cookieDomainMode: 0,
    cookiePartitioned: bool(limit('session.cookie_partitioned')),
    cookiePriority: (['low', 'medium', 'high'] as const)[mode(limit('session.cookie_priority'), [0, 1, 2], 1)]!,
    cookieMaxAgeMode: mode(limit('session.cookie_max_age_mode'), [0, 1, 2, 3], 0),
    cookieClearLegacy: bool(limit('session.cookie_clear_legacy')),
    rememberEnabled: bool(limit('session.remember_enabled')),
    rememberDefault: bool(limit('session.remember_default')),
    rememberIdleHours: limit('session.remember_idle_hours'),
    rememberAbsoluteHours: limit('session.remember_absolute_hours'),
    rememberRequireMfa: bool(limit('session.remember_require_mfa')),
    rememberPersistentCookie: bool(limit('session.remember_persistent_cookie')),
    maxPerUser: Math.max(0, Math.floor(limit('session.max_per_user'))),
    maxPerDevice: Math.max(0, Math.floor(limit('session.max_per_device'))),
    concurrentAction: (['evict_oldest', 'reject_new', 'revoke_others'] as const)[mode(limit('session.concurrent_action'), [0, 1, 2], 0)]!,
    concurrentCountRemembered: bool(limit('session.concurrent_count_remembered')),
    bindingMode: (['off', 'monitor', 'enforce'] as const)[mode(limit('session.binding_mode'), [0, 1, 2], 1)]!,
    bindingIpMode: mode(limit('session.binding_ip_mode'), [0, 1, 2], 1),
    bindingFingerprintMode: mode(limit('session.binding_fingerprint_mode'), [0, 1, 2], 2),
    bindingMismatchAction: (['revoke', 'step_up', 'audit_only'] as const)[mode(limit('session.binding_mismatch_action'), [0, 1, 2], 0)]!,
    bindingUpdateOnStepup: bool(limit('session.binding_update_on_stepup')),
    bindingGraceMinutes: Math.max(0, Math.floor(limit('session.binding_grace_minutes'))),
    privilegeRevokeMode: (['keep', 'others', 'all'] as const)[mode(limit('session.privilege_revoke_mode'), [0, 1, 2], 1)]!,
    privilegeClearStepup: bool(limit('session.privilege_clear_stepup')),
    privilegeIncludeGrants: bool(limit('session.privilege_include_grants')),
    policyApplyExisting: bool(limit('session.policy_apply_existing')),
    auditCreate: true,
    auditEnd: true,
    auditBinding: bool(limit('session.audit_binding')),
    auditPrivilege: bool(limit('session.audit_privilege')),
    auditLimit: bool(limit('session.audit_limit')),
    auditDetailLevel: mode(limit('session.audit_detail_level'), [0, 1], 1),
  };
}

export interface CookiePolicy {
  name: '__Host-sham_session' | 'sham_session';
  httpOnly: true;
  secure: boolean;
  sameSite: SameSiteMode;
  path: '/' | '/api';
  domain: undefined;
  partitioned: boolean;
  priority: CookiePriority;
  maxAgeMs: number | undefined;
}

/**
 * Cookie attributes from settings, with non-negotiable guardrails: HttpOnly is always on, Domain is never set,
 * SameSite=None/Partitioned always force Secure, deployment Secure can never be weakened by a setting, and
 * __Host- is used only with Secure + Path=/ + no Domain exactly as RFC 6265bis requires.
 */
export function cookiePolicy(input: {
  deploymentSecure: boolean;
  rememberMe: boolean;
  absoluteHours: number;
  idleHours: number;
  remainingMs?: number;
}): CookiePolicy {
  const p = sessionPolicy();
  const secure = input.deploymentSecure || p.cookieSecureRequired || p.cookieSameSite === 'none' || p.cookiePartitioned;
  const host = secure && p.cookieHostPrefix;
  const absoluteMs = Math.max(0, input.absoluteHours) * 3600_000;
  const idleMs = Math.max(0, input.idleHours) * 3600_000;
  let maxAgeMs: number | undefined;
  if (input.rememberMe) {
    maxAgeMs = p.rememberPersistentCookie ? absoluteMs : undefined;
  } else if (p.cookieMaxAgeMode === 0) maxAgeMs = absoluteMs;
  else if (p.cookieMaxAgeMode === 1) maxAgeMs = idleMs;
  else if (p.cookieMaxAgeMode === 2) maxAgeMs = Math.min(absoluteMs, idleMs);
  if (maxAgeMs !== undefined && input.remainingMs !== undefined) {
    maxAgeMs = Math.max(0, Math.min(maxAgeMs, input.remainingMs));
  }
  return {
    name: host ? '__Host-sham_session' : 'sham_session',
    httpOnly: true,
    secure,
    sameSite: p.cookieSameSite,
    path: host || p.cookiePathMode === 0 ? '/' : '/api',
    domain: undefined,
    partitioned: secure && p.cookieSameSite === 'none' && p.cookiePartitioned,
    priority: p.cookiePriority,
    maxAgeMs,
  };
}

const header = (headers: Record<string, string | string[] | undefined>, name: string): string => {
  const v = headers[name] ?? headers[name.toLowerCase()];
  return (Array.isArray(v) ? v.join(',') : v ?? '').trim().replace(/\s+/g, ' ').slice(0, 512);
};

/** A stable SHA-256 device fingerprint. Raw header values are never stored in the session row. */
export function deviceFingerprint(
  headers: Record<string, string | string[] | undefined>,
  fingerprintMode: 0 | 1 | 2 = sessionPolicy().bindingFingerprintMode,
): string | null {
  if (fingerprintMode === 0) return null;
  const ua = header(headers, 'user-agent');
  if (!ua) return null;
  const parts = fingerprintMode === 1
    ? [ua]
    : [ua, header(headers, 'sec-ch-ua'), header(headers, 'sec-ch-ua-platform'), header(headers, 'sec-ch-ua-mobile'), header(headers, 'accept-language')];
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}

function expandIpv6(ip: string): string[] | null {
  const clean = ip.toLowerCase().split('%')[0]!;
  const [leftRaw, rightRaw] = clean.split('::');
  if (rightRaw !== undefined && clean.indexOf('::') !== clean.lastIndexOf('::')) return null;
  const left = leftRaw ? leftRaw.split(':').filter(Boolean) : [];
  const right = rightRaw ? rightRaw.split(':').filter(Boolean) : [];
  const expandEmbedded = (parts: string[]): string[] => parts.flatMap((part) => {
    if (!part.includes('.')) return [part.padStart(4, '0')];
    const octets = part.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return [part];
    return [((octets[0]! << 8) | octets[1]!).toString(16).padStart(4, '0'), ((octets[2]! << 8) | octets[3]!).toString(16).padStart(4, '0')];
  });
  const l = expandEmbedded(left);
  const r = expandEmbedded(right);
  if (rightRaw === undefined) return l.length === 8 ? l : null;
  if (l.length + r.length > 8) return null;
  return [...l, ...Array.from({ length: 8 - l.length - r.length }, () => '0000'), ...r];
}

/** The value compared for optional IP binding: exact address, IPv4 /24, or IPv6 /64. */
export function ipBindingKey(ip: string | null | undefined, ipMode: 0 | 1 | 2 = sessionPolicy().bindingIpMode): string | null {
  if (!ip || ipMode === 0) return null;
  let clean = ip.trim().toLowerCase();
  if (clean.startsWith('::ffff:') && isIP(clean.slice(7)) === 4) clean = clean.slice(7);
  const version = isIP(clean);
  if (!version) return null;
  if (ipMode === 1) return clean;
  if (version === 4) {
    const p = clean.split('.');
    return `${p[0]}.${p[1]}.${p[2]}.0/24`;
  }
  const groups = expandIpv6(clean);
  return groups ? `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64` : null;
}
