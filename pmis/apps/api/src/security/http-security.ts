import type { NextFunction, Request, Response } from 'express';

/**
 * SEC27-05..08: browser security headers, CORS, the unified security log defaults and the
 * production guard, all driven by the Settings screen (setting `security.http`, migration 9977,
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
}

export const DEFAULT_PERMISSIONS_POLICY =
  'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), ' +
  'geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), ' +
  'autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()';

export const DEFAULT_PRODUCTION_GUARD: ProductionGuardSettings = {
  enabled: true, requireHttpsCors: true, requireSecureCookie: true, requireHttpsBaseUrl: true, forbidWeakHeaders: true,
};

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

function headerValue(name: string, raw: string | undefined, allowed: string[], fallback: string): string {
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

/**
 * The stored `security.http` value over a fallback (the environment bootstrap, itself over the
 * safe defaults), field by field. A missing or invalid field keeps the fallback: a damaged or
 * hand-edited row can never weaken a header, widen CORS (non-exact origins are dropped) or
 * switch a guard check off by accident. This is the runtime read path; the write path refuses
 * invalid values instead (validateHttpSecurity + the SQL door).
 */
export function httpSecurityFromStored(stored: unknown, fallback: HttpSecuritySettings = DEFAULT_HTTP_SECURITY): HttpSecuritySettings {
  if (!isRecord(stored)) return { ...fallback, corsOrigins: [...fallback.corsOrigins], productionGuard: { ...fallback.productionGuard } };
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
  };
}

/** The stored shape of one settings value: the snake_case keys of `security.http` (migration 9977). */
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
  return p;
}

/** SEC27-05: the four headers on every API answer (nginx sends the same four for the web document). `off` omits one. */
export function applySecurityHeaders(res: Response, s: HttpSecuritySettings): void {
  if (s.permissionsPolicy !== 'off') res.setHeader('Permissions-Policy', s.permissionsPolicy);
  if (s.coop !== 'off') res.setHeader('Cross-Origin-Opener-Policy', s.coop);
  if (s.coep !== 'off') res.setHeader('Cross-Origin-Embedder-Policy', s.coep);
  if (s.corp !== 'off') res.setHeader('Cross-Origin-Resource-Policy', s.corp);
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
export function corsMiddleware(s: HttpSecuritySettings) {
  const allowed = new Set(s.corsOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (!origin) return next();
    res.setHeader('Vary', 'Origin');
    const preflight = req.method === 'OPTIONS' && req.header('access-control-request-method') !== undefined;
    if (!allowed.has(origin)) {
      if (preflight) { res.status(403).json({ code: 'cors_origin_not_allowed', detail: 'This origin is not in the CORS origins setting (Settings > Security > Headers, CORS and production guard).' }); return; }
      return next();
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (s.corsAllowCredentials) res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (!preflight) return next();
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    const asked = (req.header('access-control-request-headers') ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    const granted = CORS_REQUEST_HEADERS.filter((h) => asked.length === 0 || asked.includes(h.toLowerCase()));
    res.setHeader('Access-Control-Allow-Headers', granted.join(', '));
    res.setHeader('Access-Control-Max-Age', String(s.corsMaxAgeSeconds));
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
  }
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
  const problems = productionGuardProblems(input);
  if (problems.length) throw new Error(`Refusing to start (production guard, SEC27-08):\n${problems.map((x) => `  ${x}`).join('\n')}`);
}
