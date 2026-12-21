import { describe, expect, it } from 'vitest';
import {
  applySecurityHeaders, assertProductionGuard, corsMiddleware, DEFAULT_HTTP_SECURITY,
  guardExceptionActive, httpSecurityFromStored, httpSecurityToStored, logSeverity,
  productionGuardProblems, redactSecrets, sealExport, secretIsWeak, validateHttpSecurity,
  verifyExportSeal, type HttpSecuritySettings,
} from '../src/security/http-security';

/** SEC27-05..08 local-merge completion (99998): expiring header exceptions, per-environment
 * CORS, documented guard exception + weak-secret/debug checks, unified-log severity,
 * redaction and sealed export. No database. */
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
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const withPatch = (patch: Partial<HttpSecuritySettings>): HttpSecuritySettings => ({ ...DEFAULT_HTTP_SECURITY, ...patch });

describe('header exceptions: documented, path-scoped, expiring', () => {
  const s = withPatch({
    headerExceptions: [
      { id: 'cam-connect', target: 'camera', value: 'https://meet.example', path_prefix: '/connect', reason: 'Connect guest camera for two weeks', expires_at: inDays(14) },
      { id: 'old-one', target: 'coop', value: 'unsafe-none', path_prefix: '/', reason: 'Expired relaxation must never apply', expires_at: inDays(-1) },
    ],
  });
  it('relaxes only its target on its path prefix', () => {
    const res = fakeRes();
    applySecurityHeaders(res as never, s, '/connect/room');
    expect(res.headers.get('permissions-policy')).toContain('camera=(self "https://meet.example")');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin'); // expired exception ignored
    const other = fakeRes();
    applySecurityHeaders(other as never, s, '/sites');
    expect(other.headers.get('permissions-policy')).toContain('camera=(self)');
    expect(other.headers.get('permissions-policy')).not.toContain('meet.example');
  });
  it('validation refuses undocumented, duplicate, long and expired exceptions', () => {
    const bad = withPatch({
      headerExceptions: [
        { id: 'x1', target: 'camera', value: 'self', path_prefix: '/', reason: 'short', expires_at: inDays(40) },
        { id: 'x1', target: 'coop', value: 'bogus', path_prefix: 'no-slash', reason: 'a documented reason here', expires_at: inDays(-2) },
      ],
    });
    const problems = validateHttpSecurity(bad).join('\n');
    expect(problems).toMatch(/unique/);
    expect(problems).toMatch(/documented reason/);
    expect(problems).toMatch(/at most 30 days/);
    expect(problems).toMatch(/expire in the future/);
    expect(validateHttpSecurity(s).filter((p) => p.includes('old-one'))).toHaveLength(1);
  });
  it('stored round-trip keeps exceptions and drops malformed rows', () => {
    const back = httpSecurityFromStored(httpSecurityToStored(s));
    expect(back.headerExceptions).toHaveLength(2);
    const damaged = httpSecurityFromStored({ header_exceptions: [{ id: 'ok-1', target: 'nope', value: 'self', path_prefix: '/', reason: 'documented reason', expires_at: inDays(3) }] });
    expect(damaged.headerExceptions).toEqual([]);
  });
});

describe('CORS per environment', () => {
  const s = withPatch({
    corsEnvironments: {
      ...DEFAULT_HTTP_SECURITY.corsEnvironments,
      production: { origins: ['https://partner.example'], methods: ['GET'], allowed_headers: ['authorization'], exposed_headers: ['etag'], credentials: true, max_age_seconds: 300 },
      development: { origins: ['http://localhost:5173'], methods: ['GET', 'POST'], allowed_headers: ['content-type'], exposed_headers: [], credentials: false, max_age_seconds: 60 },
    },
  });
  it('production grants only its environment origins, methods and headers', () => {
    const mw = corsMiddleware(s, 'production');
    const pre = fakeRes();
    mw(req({ origin: 'https://partner.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' }, 'OPTIONS'), pre as never, () => { throw new Error('preflight ends'); });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://partner.example');
    expect(pre.headers.get('access-control-allow-methods')).toBe('GET');
    expect(pre.headers.get('access-control-max-age')).toBe('300');
    const wrongMethod = fakeRes();
    mw(req({ origin: 'https://partner.example', 'access-control-request-method': 'DELETE' }, 'OPTIONS'), wrongMethod as never, () => { throw new Error('must refuse'); });
    expect(wrongMethod.statusCode).toBe(403);
    const devOrigin = fakeRes();
    mw(req({ origin: 'http://localhost:5173', 'access-control-request-method': 'GET' }, 'OPTIONS'), devOrigin as never, () => { throw new Error('must refuse'); });
    expect(devOrigin.statusCode).toBe(403);
  });
  it('validation: production https and never localhost; credentials cap max-age', () => {
    const bad = withPatch({
      corsEnvironments: {
        ...DEFAULT_HTTP_SECURITY.corsEnvironments,
        production: { origins: ['http://localhost:3000'], methods: ['GET'], allowed_headers: [], exposed_headers: [], credentials: true, max_age_seconds: 9000 },
      },
    });
    const problems = validateHttpSecurity(bad).join('\n');
    expect(problems).toMatch(/localhost, never allowed in production/);
    expect(problems).toMatch(/with credentials at most 7200/);
    expect(validateHttpSecurity(s)).toEqual([]);
  });
});

describe('production guard exception and guard facts', () => {
  it('weak secrets and debug switches are guard problems in production only', () => {
    const input = { nodeEnv: 'production', cookieSecure: true, appBaseUrl: 'https://x.example', httpSecurity: DEFAULT_HTTP_SECURITY, weakSecrets: ['LOG_HMAC_KEY'], debugSwitches: ['DEBUG'] };
    expect(productionGuardProblems(input).join('\n')).toMatch(/weak or development secret.*LOG_HMAC_KEY/);
    expect(productionGuardProblems(input).join('\n')).toMatch(/debugging is on.*DEBUG/);
    expect(productionGuardProblems({ ...input, nodeEnv: 'development' })).toEqual([]);
    expect(secretIsWeak('change-me')).toBe(true);
    expect(secretIsWeak('a-long-random-secret-value-123456')).toBe(false);
  });
  it('a live documented exception covers the guard; an expired or long one does not validate', () => {
    const covered = withPatch({ guardException: { reason: 'Installer window this week', expires_at: inDays(7) } });
    expect(guardExceptionActive(covered)).toBe(true);
    expect(() => assertProductionGuard({ nodeEnv: 'production', cookieSecure: false, httpSecurity: covered })).not.toThrow();
    const expired = withPatch({ guardException: { reason: 'Installer window last week', expires_at: inDays(-1) } });
    expect(guardExceptionActive(expired)).toBe(false);
    expect(() => assertProductionGuard({ nodeEnv: 'production', cookieSecure: false, httpSecurity: expired })).toThrow(/production guard/);
    const long = withPatch({ guardException: { reason: 'Installer window this month', expires_at: inDays(20) } });
    expect(validateHttpSecurity(long).join('\n')).toMatch(/at most 14 days/);
  });
});

describe('unified log helpers', () => {
  it('severity derives from the row; dangerous events rank highest', () => {
    expect(logSeverity('security', 'break_glass_used', 'success', false)).toBe('critical');
    expect(logSeverity('security', 'account_locked', 'failure', false)).toBe('high');
    expect(logSeverity('security', 'sign_in_failed', 'failure', false)).toBe('medium');
    expect(logSeverity('audit', 'http_security_update', 'success', true)).toBe('low');
    expect(logSeverity('audit', 'site_updated', 'success', false)).toBe('info');
  });
  it('secrets are redacted by key and by value shape', () => {
    const out = redactSecrets({ password: 'p', nested: { api_key: 'k', note: 'Bearer abcdefgh12345678' }, keep: 'visible' }) as Record<string, unknown>;
    expect(out.password).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).api_key).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).note).toBe('[redacted]');
    expect(out.keep).toBe('visible');
  });
  it('sealed export verifies and tampering fails', () => {
    const seal = sealExport('log-key', 'a,b\n1,2\n');
    expect(verifyExportSeal('log-key', 'a,b\n1,2\n', seal)).toBe(true);
    expect(verifyExportSeal('log-key', 'a,b\n1,3\n', seal)).toBe(false);
    expect(verifyExportSeal('other-key', 'a,b\n1,2\n', seal)).toBe(false);
  });
});
