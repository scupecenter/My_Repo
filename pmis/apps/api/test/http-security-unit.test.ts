import { describe, expect, it } from 'vitest';
import {
  applySecurityHeaders, assertProductionGuard, corsMiddleware, DEFAULT_HTTP_SECURITY,
  httpSecurityFromEnv, httpSecurityFromStored, parseCorsOrigins, productionGuardProblems, validateHttpSecurity,
} from '../src/security/http-security';
import { LogsService } from '../src/logs/logs.service';

/** SEC27-05..08 unit checks: headers/CORS settings, empty-default CORS, production guard, unified log merge. No database. */
function fakeRes() {
  const headers = new Map<string, string>();
  return {
    headers, statusCode: 0, body: undefined as unknown, ended: false,
    setHeader(k: string, v: string) { headers.set(k.toLowerCase(), v); },
    status(c: number) { this.statusCode = c; return this; },
    json(b: unknown) { this.body = b; return this; },
    end() { this.ended = true; return this; },
  };
}
const req = (headers: Record<string, string>, method = 'GET') =>
  ({ method, header: (n: string) => headers[n.toLowerCase()] }) as never;

describe('SEC27-05 headers from settings', () => {
  it('defaults send Permissions-Policy and COOP/COEP/CORP', () => {
    const res = fakeRes();
    applySecurityHeaders(res as never, DEFAULT_HTTP_SECURITY);
    expect(res.headers.get('permissions-policy')).toContain('camera=(self)');
    expect(res.headers.get('permissions-policy')).toContain('geolocation=()');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });
  it('settings override and off omits; invalid values throw', () => {
    const s = httpSecurityFromEnv({ CROSS_ORIGIN_EMBEDDER_POLICY: 'require-corp', PERMISSIONS_POLICY: 'off' });
    const res = fakeRes();
    applySecurityHeaders(res as never, s);
    expect(res.headers.has('permissions-policy')).toBe(false);
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(() => httpSecurityFromEnv({ CROSS_ORIGIN_OPENER_POLICY: 'bogus' })).toThrow(/CROSS_ORIGIN_OPENER_POLICY/);
    expect(() => httpSecurityFromEnv({ PERMISSIONS_POLICY: 'camera=(); x="<script>"' })).toThrow(/PERMISSIONS_POLICY/);
  });
});

describe('SEC27-06 CORS empty by default, exact origins only', () => {
  it('absent/empty setting parses to no origins; wildcard and paths are refused', () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins('')).toEqual([]);
    expect(parseCorsOrigins('https://a.example, https://b.example:8443')).toEqual(['https://a.example', 'https://b.example:8443']);
    expect(() => parseCorsOrigins('*')).toThrow(/exact origin/);
    expect(() => parseCorsOrigins('https://a.example/path')).toThrow(/exact origin/);
  });
  it('empty default grants nothing and refuses preflight', () => {
    const mw = corsMiddleware(DEFAULT_HTTP_SECURITY);
    const res = fakeRes(); let nexted = false;
    mw(req({ origin: 'https://evil.example' }), res as never, () => { nexted = true; });
    expect(nexted).toBe(true);
    expect(res.headers.has('access-control-allow-origin')).toBe(false);
    const pre = fakeRes();
    mw(req({ origin: 'https://evil.example', 'access-control-request-method': 'POST' }, 'OPTIONS'), pre as never, () => { throw new Error('must not pass'); });
    expect(pre.statusCode).toBe(403);
  });
  it('a listed origin is echoed exactly with credentials; preflight answers 204', () => {
    const mw = corsMiddleware({ ...DEFAULT_HTTP_SECURITY, corsOrigins: ['https://partner.example'] });
    const res = fakeRes();
    mw(req({ origin: 'https://partner.example', 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type, if-match' }, 'OPTIONS'), res as never, () => { throw new Error('must not pass'); });
    expect(res.statusCode).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://partner.example');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('access-control-allow-headers')).toContain('If-Match');
  });
});

describe('SEC27-08 production guard', () => {
  const base = { nodeEnv: 'production', cookieSecure: true, httpSecurity: DEFAULT_HTTP_SECURITY };
  it('safe production settings pass; development is not guarded', () => {
    expect(productionGuardProblems(base)).toEqual([]);
    expect(productionGuardProblems({ ...base, nodeEnv: 'development', cookieSecure: false })).toEqual([]);
  });
  it('refuses insecure cookie, http CORS origin, http base URL and weakened headers in production', () => {
    expect(() => assertProductionGuard({ ...base, cookieSecure: false })).toThrow(/COOKIE_SECURE/);
    expect(productionGuardProblems({ ...base, httpSecurity: { ...DEFAULT_HTTP_SECURITY, corsOrigins: ['http://a.example'] } }).join()).toMatch(/non-https/);
    expect(productionGuardProblems({ ...base, appBaseUrl: 'http://a.example' }).join()).toMatch(/not https/);
    expect(productionGuardProblems({ ...base, httpSecurity: { ...DEFAULT_HTTP_SECURITY, coop: 'unsafe-none', corp: 'off' } }).length).toBe(2);
  });
});

describe('SEC27-07 unified security/audit view merge', () => {
  it('merges both halves newest-first, tags source, counts per source, honours source filter', async () => {
    const svc = Object.create(LogsService.prototype) as LogsService;
    (svc as never as { auditList: unknown }).auditList = async () => ({ items: [
      { id: 2, at: '2026-12-20T10:00:00Z', action: 'b' }, { id: 1, at: '2026-12-20T08:00:00Z', action: 'a' }] });
    (svc as never as { securityList: unknown }).securityList = async () => ({ items: [
      { id: 9, at: '2026-12-20T09:00:00Z', event: 'sign_in_failed' }] });
    const out = await svc.unifiedList({ limit: '10' });
    expect(out.items.map((i) => `${i.source}:${i.id}`)).toEqual(['audit:2', 'security:9', 'audit:1']);
    expect(out.page.sources).toEqual({ audit: 2, security: 1 });
    const only = await svc.unifiedList({ source: 'security' });
    expect(only.items.map((i) => i.source)).toEqual(['security']);
    await expect(svc.unifiedList({ source: 'bogus' })).rejects.toThrow();
  });
});

describe('SEC27-05..08 Settings screen values (stored security.http)', () => {
  it('stored values override the environment fallback field by field; invalid fields fall back safe', () => {
    const env = httpSecurityFromEnv({ CORS_ALLOWED_ORIGINS: 'https://env.example', CROSS_ORIGIN_OPENER_POLICY: 'same-origin-allow-popups' });
    const s = httpSecurityFromStored({
      cors_origins: ['https://a.example', '*', 'https://a.example/path', 'https://a.example'],
      permissions_policy: 'camera=()', coop: 'bogus', coep: 'require-corp', corp: 'same-site',
      cors_max_age_seconds: 60, cors_allow_credentials: false,
      security_log_default_source: 'security', security_log_page_size: 25,
      production_guard_enabled: true, guard_require_https_cors: false,
    }, env);
    expect(s.corsOrigins).toEqual(['https://a.example']);
    expect(s.permissionsPolicy).toBe('camera=()');
    expect(s.coop).toBe('same-origin-allow-popups'); // invalid stored value: environment fallback, never the bogus value
    expect(s.coep).toBe('require-corp');
    expect(s.corp).toBe('same-site');
    expect(s.corsMaxAgeSeconds).toBe(60);
    expect(s.corsAllowCredentials).toBe(false);
    expect(s.securityLogDefaultSource).toBe('security');
    expect(s.securityLogPageSize).toBe(25);
    expect(s.productionGuard.requireHttpsCors).toBe(false);
    expect(s.productionGuard.requireSecureCookie).toBe(true); // absent key: safe default
    expect(httpSecurityFromStored(null, env)).toEqual(env);
    expect(httpSecurityFromStored('junk', env)).toEqual(env);
  });
  it('write validation refuses wildcards, weak shapes and out-of-range values', () => {
    const good = { ...DEFAULT_HTTP_SECURITY };
    expect(validateHttpSecurity(good)).toEqual([]);
    expect(validateHttpSecurity({ ...good, corsOrigins: ['*'] }).join()).toMatch(/cors/i);
    expect(validateHttpSecurity({ ...good, corsMaxAgeSeconds: 999999 }).join()).toMatch(/max_age|max age/i);
    expect(validateHttpSecurity({ ...good, securityLogPageSize: 0 }).join()).toMatch(/page/i);
    expect(validateHttpSecurity({ ...good, permissionsPolicy: 'x="<script>"' }).join()).toMatch(/permissions/i);
  });
  it('CORS answers carry the configured max-age, credentials switch and only whitelisted request headers', () => {
    const s = { ...DEFAULT_HTTP_SECURITY, corsOrigins: ['https://a.example'], corsMaxAgeSeconds: 60, corsAllowCredentials: false };
    const res = fakeRes();
    corsMiddleware(s)(req({ origin: 'https://a.example', 'access-control-request-method': 'PUT',
      'access-control-request-headers': 'content-type, x-csrf-token, x-evil, if-match' }, 'OPTIONS'), res as never, () => { throw new Error('preflight must end'); });
    expect(res.statusCode).toBe(204);
    expect(res.headers.get('access-control-max-age')).toBe('60');
    expect(res.headers.has('access-control-allow-credentials')).toBe(false);
    expect(res.headers.get('access-control-allow-headers')).toBe('Content-Type, If-Match, X-CSRF-Token');
  });
  it('production guard honours its Settings switches, each defaulting on', () => {
    const weak = { ...DEFAULT_HTTP_SECURITY, corsOrigins: ['http://a.example'], coop: 'unsafe-none' };
    const base = { nodeEnv: 'production', cookieSecure: false, appBaseUrl: 'http://a.example', httpSecurity: weak };
    expect(productionGuardProblems(base).length).toBe(4);
    const relaxed = { ...weak, productionGuard: { ...DEFAULT_HTTP_SECURITY.productionGuard, requireHttpsCors: false, forbidWeakHeaders: false } };
    expect(productionGuardProblems({ ...base, httpSecurity: relaxed }).length).toBe(2);
    const off = { ...weak, productionGuard: { ...DEFAULT_HTTP_SECURITY.productionGuard, enabled: false } };
    expect(productionGuardProblems({ ...base, httpSecurity: off })).toEqual([]);
  });
});
