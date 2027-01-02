import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * SEC27-05..08: browser security headers, CORS, the unified security log defaults and the
 * production guard, all driven by the Settings screen (setting `security.http`, migration 202701020101,
 * Settings > Security > Headers, CORS and production guard), never hard-coded per deployment.
 * The environment / installer answers are only the bootstrap fallback until an administrator
 * saves the screen once; from then on the stored setting wins, field by field.
 *
 * SEC27-05 headers: Permissions-Policy + Cross-Origin-Opener/Embedder/Resource-Policy are sent by
 * the API (here) and by nginx for the web document (infra/templates, installer settings of the
 * same names). Defaults keep the product working: camera/microphone/display-capture/fullscreen/
 * clipboard-write stay available to this origin only (Connect chat uses getUserMedia), every
 * other powerful feature is off; COOP same-origin, COEP credentialless (cross-origin map tiles
 * still load, without credentials), CORP same-origin. A value of `off` omits that header
 * (refused in production by the guard below).
 * SEC27-06 CORS: the allowed-origins list is EMPTY by default, so no cross-origin browser read
 * is ever granted until an administrator lists exact origins on the screen.
 * SEC27-07 security log: the screen carries the unified log's default source and page size; the
 * log itself is never switchable off.
 * SEC27-08 production guard: loadConfig refuses to start a production process whose bootstrap
 * settings would silently weaken the above, a Settings save that would weaken them in
 * production is refused, and a stored value that is weak in production falls back to the safe
 * defaults at runtime (see productionGuardProblems and HttpSecuritySettingsService).
 */
export interface ProductionGuardSettings {
  /** Master switch (default on). Off is shown as a notice on the screen and audited like any save. */
  enabled: boolean;
  requireHttpsCors: boolean;
  requireSecureCookie: boolean;
  requireHttpsBaseUrl: boolean;
  forbidWeakHeaders: boolean;
}

export const PERMISSION_FEATURES = [
  'accelerometer', 'ambient-light-sensor', 'autoplay', 'battery', 'camera', 'clipboard-read',
  'clipboard-write', 'display-capture', 'encrypted-media', 'fullscreen', 'gamepad', 'geolocation',
  'gyroscope', 'hid', 'idle-detection', 'local-fonts', 'magnetometer', 'microphone', 'midi',
  'payment', 'picture-in-picture', 'publickey-credentials-get', 'screen-wake-lock', 'serial',
  'speaker-selection', 'storage-access', 'usb', 'web-share', 'window-management', 'xr-spatial-tracking',
] as const;
export type PermissionFeature = (typeof PERMISSION_FEATURES)[number];

/** A documented, path-scoped, expiring relaxation of one header target (at most 30 days). */
export interface HeaderException {
  id: string;
  target: PermissionFeature | 'coop' | 'coep' | 'corp';
  /** Feature: self | none | * | exact origins space-separated. coop/coep/corp: that header's value. */
  value: string;
  path_prefix: string;
  reason: string;
  expires_at: string;
}

export const CORS_ENVIRONMENTS = ['production', 'staging', 'development'] as const;
export type CorsEnvironment = (typeof CORS_ENVIRONMENTS)[number];
export const CORS_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'] as const;

export interface CorsEnvSettings {
  origins: string[];
  methods: string[];
  allowed_headers: string[];
  exposed_headers: string[];
  credentials: boolean;
  max_age_seconds: number;
}
export type CorsEnvironments = Record<CorsEnvironment, CorsEnvSettings>;

/** A documented production-guard exception, at most 14 days; while live it covers guard problems. */
export interface GuardException { reason: string; expires_at: string }

export const LOG_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;
export type LogSeverity = (typeof LOG_SEVERITIES)[number];

export interface HttpSecuritySettings {
  /** Exact origins allowed for cross-origin browser reads. Empty (default) = none. */
  corsOrigins: string[];
  permissionsPolicy: string;
  coop: string;
  coep: string;
  corp: string;
  /** Preflight cache seconds (default 600, at most 86400). */
  corsMaxAgeSeconds: number;
  /** Send Access-Control-Allow-Credentials for the exact listed origins (default on). */
  corsAllowCredentials: boolean;
  /** SEC27-07: which half the unified security/audit log opens on. */
  securityLogDefaultSource: 'all' | 'audit' | 'security';
  /** SEC27-07: rows per unified-log page (default 50, 1..200). */
  securityLogPageSize: number;
  productionGuard: ProductionGuardSettings;
  /** Documented expiring header exceptions (default none). */
  headerExceptions: HeaderException[];
  /** Per-environment CORS (origins empty by default in every environment). */
  corsEnvironments: CorsEnvironments;
  /** Documented guard exception (default null). */
  guardException: GuardException | null;
  /** Unified log: dangerous events at/above this severity alert (default high). */
  securityLogAlertMinSeverity: LogSeverity;
  securityLogAlertsEnabled: boolean;
  securityLogExportRequiresStepUp: boolean;
}

export const DEFAULT_PERMISSIONS_POLICY =
  'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), ' +
  'geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), ' +
  'autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()';

export const DEFAULT_PRODUCTION_GUARD: ProductionGuardSettings = {
  enabled: true, requireHttpsCors: true, requireSecureCookie: true, requireHttpsBaseUrl: true, forbidWeakHeaders: true,
};

const defaultCorsEnv = (): CorsEnvSettings => ({
  origins: [], methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowed_headers: ['authorization', 'content-type', 'if-match', 'idempotency-key', 'x-request-id', 'x-csrf-token', 'x-step-up'],
  exposed_headers: ['etag', 'x-request-id'], credentials: false, max_age_seconds: 600,
});
export const DEFAULT_CORS_ENVIRONMENTS = (): CorsEnvironments => ({
  production: defaultCorsEnv(), staging: defaultCorsEnv(), development: defaultCorsEnv(),
});

export const DEFAULT_HTTP_SECURITY: HttpSecuritySettings = {
  corsOrigins: [],
  permissionsPolicy: DEFAULT_PERMISSIONS_POLICY,
  coop: 'same-origin',
  coep: 'credentialless',
  corp: 'same-origin',
  corsMaxAgeSeconds: 600,
  corsAllowCredentials: true,
  securityLogDefaultSource: 'all',
  securityLogPageSize: 50,
  productionGuard: { ...DEFAULT_PRODUCTION_GUARD },
  headerExceptions: [],
  corsEnvironments: DEFAULT_CORS_ENVIRONMENTS(),
  guardException: null,
  securityLogAlertMinSeverity: 'high',
  securityLogAlertsEnabled: true,
  securityLogExportRequiresStepUp: true,
};

export const COOP_CHOICES = ['same-origin', 'same-origin-allow-popups', 'unsafe-none', 'off'] as const;
export const COEP_CHOICES = ['require-corp', 'credentialless', 'unsafe-none', 'off'] as const;
export const CORP_CHOICES = ['same-origin', 'same-site', 'cross-origin', 'off'] as const;

const COOP_VALUES: readonly string[] = COOP_CHOICES;
const COEP_VALUES: readonly string[] = COEP_CHOICES;
const CORP_VALUES: readonly string[] = CORP_CHOICES;

/** One exact origin (`https://host[:port]`): no wildcard, no path, no credentials. Null when invalid. */
export function parseOrigin(raw: string): string | null {
  const v = raw.trim();
  if (!v || v === '*' || /[\s<>"']/.test(v)) return null;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
  return u.origin;
}

/** Comma-separated CORS_ALLOWED_ORIGINS. Absent/empty = [] (the default: no cross-origin reads). Throws on any entry that is not one exact origin. */
export function parseCorsOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [];
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const o = parseOrigin(part);
    if (o === null) throw new Error(`CORS_ALLOWED_ORIGINS entry "${part.trim()}" is not one exact origin (https://host[:port], no wildcard, no path)`);
    if (!out.includes(o)) out.push(o);
  }
  return out;
}

function headerValue(name: string, raw: string | undefined, allowed: readonly string[], fallback: string): string {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === '') return fallback;
  if (!allowed.includes(v)) throw new Error(`${name} must be one of ${allowed.join(', ')} (got: ${raw})`);
  return v;
}

/** Reads the SEC27-05/06 settings from the environment; every value has the safe default above. */
export function httpSecurityFromEnv(env: Record<string, string | undefined>): HttpSecuritySettings {
  const pp = (env.PERMISSIONS_POLICY ?? '').trim();
  if (pp !== '' && pp.toLowerCase() !== 'off' && (pp.length > 1000 || /[<>"$\\`\r\n]/.test(pp))) {
    throw new Error('PERMISSIONS_POLICY must be at most 1000 characters with no <, >, quotes or line breaks (or "off")');
  }
  return {
    corsOrigins: parseCorsOrigins(env.CORS_ALLOWED_ORIGINS),
    permissionsPolicy: pp === '' ? DEFAULT_PERMISSIONS_POLICY : pp.toLowerCase() === 'off' ? 'off' : pp,
    coop: headerValue('CROSS_ORIGIN_OPENER_POLICY', env.CROSS_ORIGIN_OPENER_POLICY, COOP_VALUES, DEFAULT_HTTP_SECURITY.coop),
    coep: headerValue('CROSS_ORIGIN_EMBEDDER_POLICY', env.CROSS_ORIGIN_EMBEDDER_POLICY, COEP_VALUES, DEFAULT_HTTP_SECURITY.coep),
    corp: headerValue('CROSS_ORIGIN_RESOURCE_POLICY', env.CROSS_ORIGIN_RESOURCE_POLICY, CORP_VALUES, DEFAULT_HTTP_SECURITY.corp),
    corsMaxAgeSeconds: DEFAULT_HTTP_SECURITY.corsMaxAgeSeconds,
    corsAllowCredentials: DEFAULT_HTTP_SECURITY.corsAllowCredentials,
    securityLogDefaultSource: DEFAULT_HTTP_SECURITY.securityLogDefaultSource,
    securityLogPageSize: DEFAULT_HTTP_SECURITY.securityLogPageSize,
    productionGuard: { ...DEFAULT_PRODUCTION_GUARD },
    headerExceptions: [],
    corsEnvironments: DEFAULT_CORS_ENVIRONMENTS(),
    guardException: null,
    securityLogAlertMinSeverity: DEFAULT_HTTP_SECURITY.securityLogAlertMinSeverity,
    securityLogAlertsEnabled: DEFAULT_HTTP_SECURITY.securityLogAlertsEnabled,
    securityLogExportRequiresStepUp: DEFAULT_HTTP_SECURITY.securityLogExportRequiresStepUp,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const boolOr = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const intIn = (v: unknown, min: number, max: number, fallback: number): number =>
  (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback);
const choiceOr = (v: unknown, allowed: readonly string[], fallback: string): string =>
  (typeof v === 'string' && allowed.includes(v.trim().toLowerCase()) ? v.trim().toLowerCase() : fallback);
const permissionsOr = (v: unknown, fallback: string): string => {
  if (typeof v !== 'string') return fallback;
  const t = v.trim();
  if (t.toLowerCase() === 'off') return 'off';
  return t !== '' && t.length <= 1000 && !/[<>"$\\`\r\n]/.test(t) ? t : fallback;
};


const HEADER_NAME_RE = /^[a-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const EXCEPTION_PATH_RE = /^\/[A-Za-z0-9/_.-~%]*$/;
const isLocalOrigin = (o: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(o);

function exceptionValueOk(target: string, value: string): boolean {
  if (target === 'coop') return ['same-origin', 'same-origin-allow-popups', 'unsafe-none'].includes(value);
  if (target === 'coep') return ['require-corp', 'credentialless', 'unsafe-none'].includes(value);
  if (target === 'corp') return ['same-origin', 'same-site', 'cross-origin'].includes(value);
  if (['self', 'none', '*'].includes(value)) return true;
  return value.split(/\s+/).every((o) => parseOrigin(o) === o);
}

/** Structurally valid stored exceptions only; expiry is judged at apply/write time, never silently dropped here. */
function exceptionsFromStored(raw: unknown, fallback: HeaderException[]): HeaderException[] {
  if (!Array.isArray(raw)) return fallback.map((e) => ({ ...e }));
  const out: HeaderException[] = [];
  const targets: readonly string[] = [...PERMISSION_FEATURES, 'coop', 'coep', 'corp'];
  for (const item of raw.slice(0, 20)) {
    if (!isRecord(item)) continue;
    const { id, target, value, path_prefix, reason, expires_at } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{3,64}$/.test(id)) continue;
    if (typeof target !== 'string' || !targets.includes(target)) continue;
    if (typeof value !== 'string' || value.length < 1 || value.length > 200 || !exceptionValueOk(target, value.trim())) continue;
    if (typeof path_prefix !== 'string' || path_prefix.length > 200 || !EXCEPTION_PATH_RE.test(path_prefix)) continue;
    if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 1000) continue;
    if (typeof expires_at !== 'string' || Number.isNaN(Date.parse(expires_at))) continue;
    if (out.some((e) => e.id === id)) continue;
    out.push({ id, target: target as HeaderException['target'], value: value.trim(), path_prefix, reason: reason.trim(), expires_at });
  }
  return out;
}

function corsEnvFromStored(raw: unknown, fallback: CorsEnvSettings): CorsEnvSettings {
  if (!isRecord(raw)) return { ...fallback, origins: [...fallback.origins], methods: [...fallback.methods], allowed_headers: [...fallback.allowed_headers], exposed_headers: [...fallback.exposed_headers] };
  const origins: string[] = [];
  if (Array.isArray(raw.origins)) {
    for (const item of raw.origins.slice(0, 50)) {
      const o = typeof item === 'string' ? parseOrigin(item) : null;
      if (o !== null && !origins.includes(o)) origins.push(o);
    }
  }
  const methods = Array.isArray(raw.methods)
    ? [...new Set(raw.methods.filter((m): m is string => typeof m === 'string' && (CORS_METHODS as readonly string[]).includes(m)))]
    : [...fallback.methods];
  const headers = (v: unknown, fb: string[]): string[] => Array.isArray(v)
    ? [...new Set(v.filter((h): h is string => typeof h === 'string' && HEADER_NAME_RE.test(h.trim().toLowerCase())).map((h) => h.trim().toLowerCase()))].slice(0, 30)
    : [...fb];
  return {
    origins: Array.isArray(raw.origins) ? origins : [...fallback.origins],
    methods: methods.length ? methods : [...fallback.methods],
    allowed_headers: headers(raw.allowed_headers, fallback.allowed_headers),
    exposed_headers: headers(raw.exposed_headers, fallback.exposed_headers),
    credentials: boolOr(raw.credentials, fallback.credentials),
    max_age_seconds: intIn(raw.max_age_seconds, 0, 86400, fallback.max_age_seconds),
  };
}

function corsEnvironmentsFromStored(raw: unknown, fallback: CorsEnvironments): CorsEnvironments {
  const src = isRecord(raw) ? raw : {};
  return {
    production: corsEnvFromStored(src.production, fallback.production),
    staging: corsEnvFromStored(src.staging, fallback.staging),
    development: corsEnvFromStored(src.development, fallback.development),
  };
}

function guardExceptionFromStored(raw: unknown, fallback: GuardException | null): GuardException | null {
  if (raw === null) return null;
  if (!isRecord(raw)) return fallback ? { ...fallback } : null;
  const { reason, expires_at } = raw as Record<string, unknown>;
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 1000) return null;
  if (typeof expires_at !== 'string' || Number.isNaN(Date.parse(expires_at))) return null;
  return { reason: reason.trim(), expires_at };
}

/** True while a documented guard exception is live. */
export function guardExceptionActive(s: HttpSecuritySettings, now = new Date()): boolean {
  return s.guardException !== null && Date.parse(s.guardException.expires_at) > now.getTime();
}

/**
 * The stored `security.http` value over a fallback (the environment bootstrap, itself over the
 * safe defaults), field by field. A missing or invalid field keeps the fallback: a damaged or
 * hand-edited row can never weaken a header, widen CORS (non-exact origins are dropped) or
 * switch a guard check off by accident. This is the runtime read path; the write path refuses
 * invalid values instead (validateHttpSecurity + the SQL door).
 */
export function httpSecurityFromStored(stored: unknown, fallback: HttpSecuritySettings = DEFAULT_HTTP_SECURITY): HttpSecuritySettings {
  if (!isRecord(stored)) return { ...fallback, corsOrigins: [...fallback.corsOrigins], productionGuard: { ...fallback.productionGuard }, headerExceptions: fallback.headerExceptions.map((e) => ({ ...e })), corsEnvironments: corsEnvironmentsFromStored(null, fallback.corsEnvironments), guardException: fallback.guardException ? { ...fallback.guardException } : null };
  const origins: string[] = [];
  if (Array.isArray(stored.cors_origins)) {
    for (const raw of stored.cors_origins.slice(0, 50)) {
      const o = typeof raw === 'string' ? parseOrigin(raw) : null;
      if (o !== null && !origins.includes(o)) origins.push(o);
    }
  }
  const g = fallback.productionGuard;
  return {
    corsOrigins: Array.isArray(stored.cors_origins) ? origins : [...fallback.corsOrigins],
    permissionsPolicy: permissionsOr(stored.permissions_policy, fallback.permissionsPolicy),
    coop: choiceOr(stored.coop, COOP_VALUES, fallback.coop),
    coep: choiceOr(stored.coep, COEP_VALUES, fallback.coep),
    corp: choiceOr(stored.corp, CORP_VALUES, fallback.corp),
    corsMaxAgeSeconds: intIn(stored.cors_max_age_seconds, 0, 86400, fallback.corsMaxAgeSeconds),
    corsAllowCredentials: boolOr(stored.cors_allow_credentials, fallback.corsAllowCredentials),
    securityLogDefaultSource: choiceOr(stored.security_log_default_source, ['all', 'audit', 'security'],
      fallback.securityLogDefaultSource) as HttpSecuritySettings['securityLogDefaultSource'],
    securityLogPageSize: intIn(stored.security_log_page_size, 1, 200, fallback.securityLogPageSize),
    productionGuard: {
      enabled: boolOr(stored.production_guard_enabled, g.enabled),
      requireHttpsCors: boolOr(stored.guard_require_https_cors, g.requireHttpsCors),
      requireSecureCookie: boolOr(stored.guard_require_secure_cookie, g.requireSecureCookie),
      requireHttpsBaseUrl: boolOr(stored.guard_require_https_base_url, g.requireHttpsBaseUrl),
      forbidWeakHeaders: boolOr(stored.guard_forbid_weak_headers, g.forbidWeakHeaders),
    },
    headerExceptions: exceptionsFromStored(stored.header_exceptions, fallback.headerExceptions),
    corsEnvironments: corsEnvironmentsFromStored(stored.cors_environments, fallback.corsEnvironments),
    guardException: 'guard_exception' in stored ? guardExceptionFromStored(stored.guard_exception, fallback.guardException) : (fallback.guardException ? { ...fallback.guardException } : null),
    securityLogAlertMinSeverity: choiceOr(stored.security_log_alert_min_severity, LOG_SEVERITIES, fallback.securityLogAlertMinSeverity) as LogSeverity,
    securityLogAlertsEnabled: boolOr(stored.security_log_alerts_enabled, fallback.securityLogAlertsEnabled),
    securityLogExportRequiresStepUp: boolOr(stored.security_log_export_requires_step_up, fallback.securityLogExportRequiresStepUp),
  };
}

/** The stored shape of one settings value: the snake_case keys of `security.http` (migration 202701020101). */
export function httpSecurityToStored(s: HttpSecuritySettings): Record<string, unknown> {
  return {
    cors_origins: [...s.corsOrigins],
    permissions_policy: s.permissionsPolicy,
    coop: s.coop, coep: s.coep, corp: s.corp,
    cors_max_age_seconds: s.corsMaxAgeSeconds,
    cors_allow_credentials: s.corsAllowCredentials,
    security_log_default_source: s.securityLogDefaultSource,
    security_log_page_size: s.securityLogPageSize,
    production_guard_enabled: s.productionGuard.enabled,
    guard_require_https_cors: s.productionGuard.requireHttpsCors,
    guard_require_secure_cookie: s.productionGuard.requireSecureCookie,
    guard_require_https_base_url: s.productionGuard.requireHttpsBaseUrl,
    guard_forbid_weak_headers: s.productionGuard.forbidWeakHeaders,
    header_exceptions: s.headerExceptions.map((e) => ({ ...e })),
    cors_environments: Object.fromEntries(CORS_ENVIRONMENTS.map((env) => [env, {
      origins: [...s.corsEnvironments[env].origins], methods: [...s.corsEnvironments[env].methods],
      allowed_headers: [...s.corsEnvironments[env].allowed_headers], exposed_headers: [...s.corsEnvironments[env].exposed_headers],
      credentials: s.corsEnvironments[env].credentials, max_age_seconds: s.corsEnvironments[env].max_age_seconds,
    }])),
    guard_exception: s.guardException ? { ...s.guardException } : null,
    security_log_alert_min_severity: s.securityLogAlertMinSeverity,
    security_log_alerts_enabled: s.securityLogAlertsEnabled,
    security_log_export_requires_step_up: s.securityLogExportRequiresStepUp,
  };
}

/** Strict write validation for the Settings screen: every problem, empty = safe to save. */
export function validateHttpSecurity(s: HttpSecuritySettings): string[] {
  const p: string[] = [];
  if (s.corsOrigins.length > 50) p.push('cors_origins: at most 50 origins');
  for (const o of s.corsOrigins) {
    if (parseOrigin(o) !== o) p.push(`cors_origins: "${o}" is not one exact origin (https://host[:port], no wildcard, no path)`);
  }
  if (new Set(s.corsOrigins).size !== s.corsOrigins.length) p.push('cors_origins: an origin is listed twice');
  if (permissionsOr(s.permissionsPolicy, '') === '') {
    p.push('permissions_policy: at most 1000 characters with no <, >, quotes, $, backslash, backtick or line breaks (or "off")');
  }
  if (!COOP_VALUES.includes(s.coop)) p.push(`coop: one of ${COOP_VALUES.join(', ')}`);
  if (!COEP_VALUES.includes(s.coep)) p.push(`coep: one of ${COEP_VALUES.join(', ')}`);
  if (!CORP_VALUES.includes(s.corp)) p.push(`corp: one of ${CORP_VALUES.join(', ')}`);
  if (!Number.isInteger(s.corsMaxAgeSeconds) || s.corsMaxAgeSeconds < 0 || s.corsMaxAgeSeconds > 86400) {
    p.push('cors_max_age_seconds: a whole number of seconds, 0 to 86400');
  }
  if (!['all', 'audit', 'security'].includes(s.securityLogDefaultSource)) p.push('security_log_default_source: all, audit or security');
  if (!Number.isInteger(s.securityLogPageSize) || s.securityLogPageSize < 1 || s.securityLogPageSize > 200) {
    p.push('security_log_page_size: a whole number, 1 to 200');
  }
  const now = Date.now();
  if (s.headerExceptions.length > 20) p.push('header_exceptions: at most 20 exceptions');
  if (new Set(s.headerExceptions.map((e) => e.id)).size !== s.headerExceptions.length) p.push('header_exceptions: exception ids are unique');
  for (const e of s.headerExceptions) {
    const exp = Date.parse(e.expires_at);
    if (Number.isNaN(exp) || exp <= now) p.push(`header_exceptions: "${e.id}" must expire in the future`);
    else if (exp - now > 30 * 86_400_000) p.push(`header_exceptions: "${e.id}" lasts at most 30 days`);
    if (!EXCEPTION_PATH_RE.test(e.path_prefix)) p.push(`header_exceptions: "${e.id}" path_prefix is a plain path prefix`);
    if (e.reason.trim().length < 10) p.push(`header_exceptions: "${e.id}" needs a documented reason (10+ characters)`);
    if (!exceptionValueOk(e.target, e.value)) p.push(`header_exceptions: "${e.id}" value is not valid for ${e.target}`);
  }
  for (const env of CORS_ENVIRONMENTS) {
    const c = s.corsEnvironments[env];
    if (c.origins.length > 50) p.push(`cors_environments.${env}.origins: at most 50 origins`);
    for (const o of c.origins) {
      if (parseOrigin(o) !== o) p.push(`cors_environments.${env}.origins: "${o}" is not one exact origin`);
      else if (env === 'production' && isLocalOrigin(o)) p.push(`cors_environments.production.origins: "${o}" is localhost, never allowed in production`);
      else if (env !== 'development' && !o.startsWith('https://') && !isLocalOrigin(o)) p.push(`cors_environments.${env}.origins: "${o}" must be https (http only for localhost)`);
    }
    if (new Set(c.origins).size !== c.origins.length) p.push(`cors_environments.${env}.origins: an origin is listed twice`);
    if (c.methods.length === 0 || c.methods.some((m) => !(CORS_METHODS as readonly string[]).includes(m))) p.push(`cors_environments.${env}.methods: one or more of ${CORS_METHODS.join(', ')}`);
    for (const h of [...c.allowed_headers, ...c.exposed_headers]) {
      if (!HEADER_NAME_RE.test(h)) p.push(`cors_environments.${env}: "${h}" is not a header name`);
    }
    if (!Number.isInteger(c.max_age_seconds) || c.max_age_seconds < 0 || c.max_age_seconds > 86400) p.push(`cors_environments.${env}.max_age_seconds: 0 to 86400`);
    if (c.credentials && c.max_age_seconds > 7200) p.push(`cors_environments.${env}.max_age_seconds: with credentials at most 7200`);
  }
  if (s.guardException) {
    const exp = Date.parse(s.guardException.expires_at);
    if (Number.isNaN(exp) || exp <= now) p.push('guard_exception: must expire in the future');
    else if (exp - now > 14 * 86_400_000) p.push('guard_exception: lasts at most 14 days');
    if (s.guardException.reason.trim().length < 10) p.push('guard_exception: needs a documented reason (10+ characters)');
  }
  if (!(LOG_SEVERITIES as readonly string[]).includes(s.securityLogAlertMinSeverity)) p.push('security_log_alert_min_severity: info, low, medium, high or critical');
  return p;
}

/** SEC27-05: the four headers on every API answer (nginx sends the same four for the web document). `off` omits one. */
export function applySecurityHeaders(res: Response, s: HttpSecuritySettings, path = '/', now = new Date()): void {
  let pp = s.permissionsPolicy, coop = s.coop, coep = s.coep, corp = s.corp;
  for (const e of s.headerExceptions) {
    if (Date.parse(e.expires_at) <= now.getTime()) continue; // expired: never applies
    if (!path.startsWith(e.path_prefix)) continue; // path-scoped only
    if (e.target === 'coop') coop = e.value;
    else if (e.target === 'coep') coep = e.value;
    else if (e.target === 'corp') corp = e.value;
    else if (pp !== 'off') {
      const rendered = e.value === 'none' ? '()' : e.value === 'self' ? '(self)' : e.value === '*' ? '*'
        : `(self ${e.value.split(/\s+/).map((o) => `"${o}"`).join(' ')})`;
      const re = new RegExp(`(^|,\\s*)${e.target}=[^,]*`);
      pp = re.test(pp) ? pp.replace(re, `$1${e.target}=${rendered}`) : `${pp}, ${e.target}=${rendered}`;
    }
  }
  if (pp !== 'off') res.setHeader('Permissions-Policy', pp);
  if (coop !== 'off') res.setHeader('Cross-Origin-Opener-Policy', coop);
  if (coep !== 'off') res.setHeader('Cross-Origin-Embedder-Policy', coep);
  if (corp !== 'off') res.setHeader('Cross-Origin-Resource-Policy', corp);
}

/**
 * SEC27-06: CORS for the exact origins in the settings only. With the empty default nothing is
 * granted: a simple cross-origin request gets no Access-Control-Allow-Origin (the browser hides
 * the answer) and a preflight is refused 403. An allowed origin is echoed exactly (never `*`,
 * because answers carry the session cookie), with credentials while that switch is on, the
 * methods the API uses, only the whitelisted request headers (a requested header is never
 * echoed back blindly) and the configured preflight cache.
 */
const CORS_REQUEST_HEADERS = ['Content-Type', 'Authorization', 'If-Match', 'Idempotency-Key', 'X-Request-Id', 'X-CSRF-Token', 'X-Step-Up'];
export function corsMiddleware(s: HttpSecuritySettings, environment: CorsEnvironment = 'production') {
  const flat = new Set(s.corsOrigins);
  const env = s.corsEnvironments[environment];
  const envOrigins = new Set(env.origins);
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (!origin) return next();
    res.setHeader('Vary', 'Origin');
    const preflight = req.method === 'OPTIONS' && req.header('access-control-request-method') !== undefined;
    const viaEnv = envOrigins.has(origin);
    if (!viaEnv && !flat.has(origin)) {
      if (preflight) { res.status(403).json({ code: 'cors_origin_not_allowed', detail: 'This origin is not in the CORS origins setting (Settings > Security > Headers, CORS and production guard).' }); return; }
      return next();
    }
    if (viaEnv && preflight) {
      const method = (req.header('access-control-request-method') ?? '').toUpperCase();
      if (!env.methods.includes(method)) {
        res.status(403).json({ code: 'cors_method_not_allowed', detail: `Method ${method} is not allowed for this origin in the ${environment} CORS settings.` }); return;
      }
      const asked = (req.header('access-control-request-headers') ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
      const simple = new Set(['accept', 'accept-language', 'content-language', 'content-type']);
      if (asked.some((h) => !simple.has(h) && !env.allowed_headers.includes(h))) {
        res.status(403).json({ code: 'cors_header_not_allowed', detail: 'A requested header is not in the allowed headers of the CORS settings for this environment.' }); return;
      }
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (viaEnv ? env.credentials : s.corsAllowCredentials) res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (viaEnv && env.exposed_headers.length) {
      res.setHeader('Access-Control-Expose-Headers', env.exposed_headers.map((h) => h.replace(/(^|-)([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())).join(', '));
    }
    if (!preflight) return next();
    if (viaEnv) {
      res.setHeader('Access-Control-Allow-Methods', env.methods.join(', '));
      if (env.allowed_headers.length) {
        res.setHeader('Access-Control-Allow-Headers', env.allowed_headers.map((h) => h.replace(/(^|-)([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase())).join(', '));
      }
      res.setHeader('Access-Control-Max-Age', String(env.max_age_seconds));
    } else {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      const asked = (req.header('access-control-request-headers') ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
      const granted = CORS_REQUEST_HEADERS.filter((h) => asked.length === 0 || asked.includes(h.toLowerCase()));
      res.setHeader('Access-Control-Allow-Headers', granted.join(', '));
      res.setHeader('Access-Control-Max-Age', String(s.corsMaxAgeSeconds));
    }
    res.status(204).end();
  };
}

/**
 * SEC27-08 production guard: a production process refuses settings that would silently weaken
 * the browser protections. Development/test keep the freedom (plain-http local origins, header
 * experiments); production does not. Returns the problems; empty = safe to start.
 */
export function productionGuardProblems(input: {
  nodeEnv: string; cookieSecure: boolean; appBaseUrl?: string; httpSecurity: HttpSecuritySettings;
  /** Names only, never values: secrets that are empty, short or a known development value. */
  weakSecrets?: string[];
  /** Environment switches that turn on detailed debugging. */
  debugSwitches?: string[];
}): string[] {
  const h = input.httpSecurity;
  const g = h.productionGuard ?? DEFAULT_PRODUCTION_GUARD;
  if (input.nodeEnv !== 'production' || !g.enabled) return [];
  const p: string[] = [];
  if (g.requireSecureCookie && !input.cookieSecure) p.push('COOKIE_SECURE=false in production: the session cookie would travel over plain http');
  if (g.requireHttpsCors) {
    for (const o of h.corsOrigins) {
      if (!o.startsWith('https://')) p.push(`the CORS origins setting contains a non-https origin in production: ${o}`);
    }
    for (const o of h.corsEnvironments.production.origins) {
      if (!o.startsWith('https://') || isLocalOrigin(o)) p.push(`the production CORS environment contains a non-https or localhost origin: ${o}`);
    }
  }
  for (const name of input.weakSecrets ?? []) p.push(`weak or development secret in production: ${name}`);
  for (const name of input.debugSwitches ?? []) p.push(`detailed debugging is on in production: ${name}`);
  if (g.requireHttpsBaseUrl && input.appBaseUrl && !input.appBaseUrl.startsWith('https://')) {
    p.push('APP_BASE_URL/APP_URL is not https in production: mailed links would downgrade the session');
  }
  if (g.forbidWeakHeaders) {
    if (h.permissionsPolicy === 'off') p.push('Permissions-Policy is off in production');
    if (h.coop === 'off' || h.coop === 'unsafe-none') p.push(`Cross-Origin-Opener-Policy=${h.coop} in production`);
    if (h.coep === 'off' || h.coep === 'unsafe-none') p.push(`Cross-Origin-Embedder-Policy=${h.coep} in production`);
    if (h.corp === 'off' || h.corp === 'cross-origin') p.push(`Cross-Origin-Resource-Policy=${h.corp} in production`);
  }
  return p;
}

export function assertProductionGuard(input: Parameters<typeof productionGuardProblems>[0]): void {
  if (guardExceptionActive(input.httpSecurity)) return; // documented, expiring (at most 14 days)
  const problems = productionGuardProblems(input);
  if (problems.length) throw new Error(`Refusing to start (production guard, SEC27-08):\n${problems.map((x) => `  ${x}`).join('\n')}`);
}

// ---------------------------------------------------------------- guard facts + unified log helpers

/** Known development/default secret values that must never reach production (compared, never stored). */
const DEV_SECRET_VALUES = new Set([
  '', 'change-me', 'changeme', 'secret', 'password', 'dev', 'development', 'test', 'example',
  '0123456789abcdef', 'test-only-hmac-key-0123456789abcdef',
  '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
  'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100',
]);

export function secretIsWeak(value: string | undefined | null): boolean {
  if (!value) return true;
  const v = value.trim();
  return v.length < 16 || DEV_SECRET_VALUES.has(v.toLowerCase()) || /^(.)\1+$/.test(v);
}

export const severityRank = (sev: string): number => Math.max(0, (LOG_SEVERITIES as readonly string[]).indexOf(sev));

/** Severity of one unified-log row, derived from the source row only (no second log). */
export function logSeverity(source: 'audit' | 'security', event: string, outcome: string, privileged: boolean): LogSeverity {
  const e = event.toLowerCase();
  if (/(break_glass|integrity_failure|production_guard_blocked|cors_origin_rejected)/.test(e)) return 'critical';
  if (/(locked|rate_limited|two_factor_failed|step_up_failed|export_refused|password_reset|mfa_exemption)/.test(e)) return 'high';
  if (outcome === 'failure' || /(_failed|_refused|_rejected|_denied)/.test(e)) return 'medium';
  if (privileged || /(http_security_update|security_options_update|log_retention|security_alert)/.test(e)) return 'low';
  return source === 'security' ? 'low' : 'info';
}

const SECRET_KEY_RE = /(password|passwd|secret|token|api[_-]?key|private|credential|authorization|cookie|totp|otp|recovery|hash|salt|signature)/i;
const SECRET_VALUE_RE = /(Bearer\s+[A-Za-z0-9._~+/=-]{8,}|[A-Fa-f0-9]{64,}|\$argon2[^\s"']+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g;

/** Deep-redacts secrets from a log detail before it is shown or exported. */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[redacted]';
  if (typeof value === 'string') return value.replace(SECRET_VALUE_RE, '[redacted]');
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [
      k, SECRET_KEY_RE.test(k) ? '[redacted]' : redactSecrets(v, depth + 1),
    ]));
  }
  return value;
}

/** The seal of one exported file: HMAC over its exact bytes, verifiable with the log key. */
export function sealExport(key: string, body: string): string {
  return createHmac('sha256', key).update(body, 'utf8').digest('hex');
}

export function verifyExportSeal(key: string, body: string, seal: string): boolean {
  const expected = Buffer.from(sealExport(key, body), 'utf8');
  const given = Buffer.from((seal ?? '').trim().toLowerCase(), 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}
