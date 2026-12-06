import { describe, expect, it } from 'vitest';
import { ProblemException } from '../src/common/problem';
import { ProblemFilter } from '../src/common/problem.filter';

/** RFC 9110: every 401 the filter serves carries the WWW-Authenticate challenge, so API and BI clients know to send a bearer token. */
function run(e: unknown) {
  const headers: Record<string, string> = {};
  const res: any = {
    getHeader: () => 'req-1', hasHeader: (k: string) => k.toLowerCase() in headers,
    setHeader(k: string, v: string) { headers[k.toLowerCase()] = v; return this; },
    status() { return this; }, type() { return this; }, json() { return this; }, send() { return this; }, end() { return this; },
  };
  const req: any = { method: 'GET', originalUrl: '/api/v1/bi/datasets', route: { path: '/api/v1/bi/datasets' }, id: 'req-1', headers: {} };
  const host: any = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  new ProblemFilter({ write: async () => undefined } as never).catch(e, host);
  return headers;
}

describe('ProblemFilter: WWW-Authenticate on 401', () => {
  it('a 401 carries the Bearer challenge', () => {
    expect(run(new ProblemException(401, 'unauthenticated', {}))['www-authenticate']).toBe('Bearer');
  });
  it('a 403 carries no challenge', () => {
    expect(run(new ProblemException(403, 'action_forbidden', {}))['www-authenticate']).toBeUndefined();
  });
  it('a 401 with its own challenge keeps it', () => {
    expect(run(new ProblemException(401, 'unauthenticated', { headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } }))['www-authenticate']).toBe('Bearer error="invalid_token"');
  });
});
