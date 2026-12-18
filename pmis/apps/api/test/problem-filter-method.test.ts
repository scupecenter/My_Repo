import { describe, expect, it } from 'vitest';
import { HttpException } from '@nestjs/common';
import { ProblemFilter } from '../src/db/problem.filter';

// SKILLS-FIX-20261218-05: a known route with a wrong method answers a
// semantic 405 method_not_allowed, not a disguised 404; an unknown route
// stays 404 not_found.
function run(status: number) {
  const filter = new ProblemFilter();
  let sent = { status: 0, body: '' };
  const res = {
    getHeader: () => undefined,
    hasHeader: () => true,
    setHeader: () => undefined,
    status(code: number) { sent.status = code; return this; },
    type() { return this; },
    send(body: string) { sent.body = body; return this; },
  };
  const req = { id: 'test-req', method: 'DELETE', originalUrl: '/api/sites', route: { path: '/sites' } };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  filter.catch(new HttpException('x', status), host as never);
  return { status: sent.status, body: JSON.parse(sent.body) as { code: string; status: number } };
}

describe('problem filter method semantics', () => {
  it('405 stays 405 with code method_not_allowed', () => {
    const r = run(405);
    expect(r.status).toBe(405);
    expect(r.body.code).toBe('method_not_allowed');
    expect(r.body.status).toBe(405);
  });
  it('404 stays 404 with code not_found', () => {
    const r = run(404);
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('not_found');
  });
});
