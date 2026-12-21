import type { NextFunction, Request, Response } from 'express';

/**
 * SEC27-05..08: browser security headers, CORS and the production guard, all driven by settings
 * (environment / installer answers), never hard-coded per deployment.
 *
 * SEC27-05 headers: Permissions-Policy + Cross-Origin-Opener/Embedder/Resource-Policy are sent by
 * the API (here) and by nginx for the web document (infra/templates, installer settings of the
 * same names). Defaults keep the product working: camera/microphone/display-capture/fullscreen/
 * clipboard-write stay available to this origin only (Connect chat uses getUserMedia), every
 * other powerful feature is off; COOP same-origin, COEP credentialless (cross-origin map tiles
 * still load, without credentials), CORP same-origin. A value of `off` omits that header
 * (refused in production by the guard below).
 * SEC27-06 CORS: the allowed-origins list is EMPTY by default, so no cross-origin browser read
 * is ever granted until an administrator lists exact origins in CORS_ALLOWED_ORIGINS.
 * SEC27-08 production guard: loadConfig refuses to start a production process whose settings
 * would silently weaken the above (see assertProductionGuard).
 */
export interface HttpSecuritySettings {
  /** Exact origins allowed for cross-origin browser reads. Empty (default) = none. */
  corsOrigins: string[];
  permissionsPolicy: string;
  coop: string;
  coep: string;
  corp: string;
}

export const DEFAULT_PERMISSIONS_POLICY =
  'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), ' +
  'geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), ' +
  'autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()';

export const DEFAULT_HTTP_SECURITY: HttpSecuritySettings = {
  corsOrigins: [],
  permissionsPolicy: DEFAULT_PERMISSIONS_POLICY,
  coop: 'same-origin',
  coep: 'credentialless',
  corp: 'same-origin',
};

const COOP_VALUES = ['same-origin', 'same-origin-allow-popups', 'unsafe-none', 'off'];
const COEP_VALUES = ['require-corp', 'credentialless', 'unsafe-none', 'off'];
const CORP_VALUES = ['same-origin', 'same-site', 'cross-origin', 'off'];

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
  if (pp !== '' && pp.toLowerCase() !== 'off' && (pp.length > 1000 || /[<>"\r\n]/.test(pp))) {
    throw new Error('PERMISSIONS_POLICY must be at most 1000 characters with no <, >, quotes or line breaks (or "off")');
  }
  return {
    corsOrigins: parseCorsOrigins(env.CORS_ALLOWED_ORIGINS),
    permissionsPolicy: pp === '' ? DEFAULT_PERMISSIONS_POLICY : pp.toLowerCase() === 'off' ? 'off' : pp,
    coop: headerValue('CROSS_ORIGIN_OPENER_POLICY', env.CROSS_ORIGIN_OPENER_POLICY, COOP_VALUES, DEFAULT_HTTP_SECURITY.coop),
    coep: headerValue('CROSS_ORIGIN_EMBEDDER_POLICY', env.CROSS_ORIGIN_EMBEDDER_POLICY, COEP_VALUES, DEFAULT_HTTP_SECURITY.coep),
    corp: headerValue('CROSS_ORIGIN_RESOURCE_POLICY', env.CROSS_ORIGIN_RESOURCE_POLICY, CORP_VALUES, DEFAULT_HTTP_SECURITY.corp),
  };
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
 * because answers carry the session cookie), with credentials, the methods/headers the API uses
 * and a 600 s preflight cache.
 */
export function corsMiddleware(s: HttpSecuritySettings) {
  const allowed = new Set(s.corsOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (!origin) return next();
    res.setHeader('Vary', 'Origin');
    const preflight = req.method === 'OPTIONS' && req.header('access-control-request-method') !== undefined;
    if (!allowed.has(origin)) {
      if (preflight) { res.status(403).json({ code: 'cors_origin_not_allowed', detail: 'This origin is not in CORS_ALLOWED_ORIGINS.' }); return; }
      return next();
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (!preflight) return next();
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', req.header('access-control-request-headers') ?? 'Content-Type, Authorization, If-Match, Idempotency-Key, X-Request-Id');
    res.setHeader('Access-Control-Max-Age', '600');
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
  if (input.nodeEnv !== 'production') return [];
  const p: string[] = [];
  if (!input.cookieSecure) p.push('COOKIE_SECURE=false in production: the session cookie would travel over plain http');
  for (const o of input.httpSecurity.corsOrigins) {
    if (!o.startsWith('https://')) p.push(`CORS_ALLOWED_ORIGINS contains a non-https origin in production: ${o}`);
  }
  if (input.appBaseUrl && !input.appBaseUrl.startsWith('https://')) p.push('APP_BASE_URL/APP_URL is not https in production: mailed links would downgrade the session');
  const h = input.httpSecurity;
  if (h.permissionsPolicy === 'off') p.push('PERMISSIONS_POLICY=off in production');
  if (h.coop === 'off' || h.coop === 'unsafe-none') p.push(`CROSS_ORIGIN_OPENER_POLICY=${h.coop} in production`);
  if (h.coep === 'off' || h.coep === 'unsafe-none') p.push(`CROSS_ORIGIN_EMBEDDER_POLICY=${h.coep} in production`);
  if (h.corp === 'off' || h.corp === 'cross-origin') p.push(`CROSS_ORIGIN_RESOURCE_POLICY=${h.corp} in production`);
  return p;
}

export function assertProductionGuard(input: Parameters<typeof productionGuardProblems>[0]): void {
  const problems = productionGuardProblems(input);
  if (problems.length) throw new Error(`Refusing to start (production guard, SEC27-08):\n${problems.map((x) => `  ${x}`).join('\n')}`);
}
