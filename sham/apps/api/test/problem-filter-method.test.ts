import type { NestExpressApplication } from '@nestjs/platform-express';
import { HttpException } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowedMethodsForPath, collectExpressRoutes, methodNotAllowedMiddleware } from '../src/common/method-not-allowed';
import { ProblemFilter } from '../src/db/problem.filter';
import { API, startApp } from './helpers';

// SKILLS-FIX-20261218-05: a known route with a wrong method answers a
// semantic 405 method_not_allowed with an Allow header (RFC 9110), not a
// disguised 404; an unknown route stays 404 not_found. The unit cases pin
// the filter and the middleware; the last suite proves it in real routing
// on the built app, where Nest/Express would otherwise answer 404 for a
// wrong method because no controller throws MethodNotAllowedException.
function run(exception: HttpException) {
  const filter = new ProblemFilter();
  const sent = { status: 0, body: '', headers: {} as Record<string, string> };
  const res = {
    getHeader: () => undefined,
    hasHeader: () => true,
    setHeader: (k: string, v: string) => { sent.headers[k] = v; },
    status(code: number) { sent.status = code; return this; },
    type() { return this; },
    send(body: string) { sent.body = body; return this; },
  };
  const req = { id: 'test-req', method: 'DELETE', originalUrl: '/api/v1/health', route: { path: '/health' } };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  filter.catch(exception, host as never);
  return { status: sent.status, headers: sent.headers, body: JSON.parse(sent.body) as { code: string; status: number } };
}

describe('problem filter method semantics', () => {
  it('405 stays 405 with code method_not_allowed', () => {
    const r = run(new HttpException('x', 405));
    expect(r.status).toBe(405);
    expect(r.body.code).toBe('method_not_allowed');
    expect(r.body.status).toBe(405);
  });
  it('a manually thrown 405 keeps its declared Allow header', () => {
    const r = run(new HttpException({ allow: 'GET, HEAD' }, 405));
    expect(r.status).toBe(405);
    expect(r.headers.Allow).toBe('GET, HEAD');
  });
  it('404 stays 404 with code not_found', () => {
    const r = run(new HttpException('x', 404));
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('not_found');
  });
});

describe('method-not-allowed middleware over the registered routes', () => {
  // The Express 5 shape: app.router.stack, route layers carry
  // route.path + route.methods (an all-methods route records `_all`).
  const layer = (path: string, methods: string[]) => ({
    route: { path, methods: Object.fromEntries(methods.map((m) => [m, true])) },
  });
  const instance = {
    router: {
      stack: [
        { route: undefined, handle: () => undefined },
        layer('/api/v1/health', ['get']),
        layer('/api/v1/sites/:id', ['get', 'patch', 'delete']),
        layer('/api/v1/any', ['_all']),
        // The real Nest not-found mount: a sub-router holding '*path' for
        // all methods, with no path on the layer itself (Express 5).
        { route: undefined, handle: { stack: [layer('*path', ['_all'])] } },
      ],
    },
  };

  function call(method: string, path: string) {
    const out = { next: false, status: 0, headers: {} as Record<string, string>, body: '' };
    const req = { method, path, originalUrl: `${path}?token=secret`, id: 'test-req' };
    const res = {
      getHeader: () => undefined,
      setHeader: (k: string, v: string) => { out.headers[k] = v; },
      status(code: number) { out.status = code; return this; },
      type() { return this; },
      send(body: string) { out.body = body; return this; },
    };
    methodNotAllowedMiddleware(instance, '/api/v1')(req as never, res as never, () => { out.next = true; });
    return out;
  }

  it('reads the registered route table, `_all` included', () => {
    const routes = collectExpressRoutes(instance);
    expect(allowedMethodsForPath(routes, '/api/v1/health')).toEqual(['GET']);
    expect(allowedMethodsForPath(routes, '/api/v1/sites/abc')?.sort()).toEqual(['DELETE', 'GET', 'PATCH']);
    expect(allowedMethodsForPath(routes, '/api/v1/nope')).toBeNull();
  });
  it('wrong method on a known route: 405 problem+json with Allow', () => {
    const r = call('DELETE', '/api/v1/health');
    expect(r.next).toBe(false);
    expect(r.status).toBe(405);
    expect(r.headers.Allow).toBe('GET, HEAD, OPTIONS');
    const body = JSON.parse(r.body) as { code: string; status: number; instance: string };
    expect(body.code).toBe('method_not_allowed');
    expect(body.status).toBe(405);
    expect(body.instance).toBe('/api/v1/health');
  });
  it('unknown route, known method, HEAD, OPTIONS and all-methods pass on', () => {
    expect(call('GET', '/api/v1/nope').next).toBe(true);
    expect(call('PATCH', '/api/v1/sites/abc').next).toBe(true);
    expect(call('HEAD', '/api/v1/health').next).toBe(true);
    expect(call('OPTIONS', '/api/v1/health').next).toBe(true);
    expect(call('DELETE', '/api/v1/any').next).toBe(true);
    expect(call('DELETE', '/health').next).toBe(true);
  });
});

describe('405 with Allow in real routing (built app)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => { app = await startApp(); });
  afterAll(async () => { await app.close(); });

  it('DELETE on the GET-only health route answers 405 method_not_allowed with Allow naming GET', async () => {
    const r = await request(app.getHttpServer()).delete(`${API}/health`);
    expect(r.status).toBe(405);
    expect(r.headers['content-type']).toContain('application/problem+json');
    expect(r.headers.allow).toContain('GET');
    expect(r.body.code).toBe('method_not_allowed');
    expect(r.body.status).toBe(405);
  });
  it('an unknown route still answers 404 not_found', async () => {
    const r = await request(app.getHttpServer()).get(`${API}/no-such-route-item05`);
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('not_found');
  });
  it('HEAD and OPTIONS on the health route are not 405', async () => {
    const head = await request(app.getHttpServer()).head(`${API}/health`);
    expect(head.status).not.toBe(405);
    const options = await request(app.getHttpServer()).options(`${API}/health`);
    expect(options.status).not.toBe(405);
  });
});
