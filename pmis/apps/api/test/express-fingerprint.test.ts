import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { securityHeaders } from '../src/common/request-id';

/** Strix 2026-12-18 potential 13: no Express fingerprint on API responses. */
describe('express fingerprint', () => {
  it('securityHeaders removes X-Powered-By and sets the plain security headers', () => {
    const headers = new Map<string, string>();
    const res = {
      setHeader: vi.fn((k: string, v: string) => headers.set(k.toLowerCase(), v)),
      removeHeader: vi.fn((k: string) => headers.delete(k.toLowerCase())),
    };
    headers.set('x-powered-by', 'Express');
    const next = vi.fn();
    securityHeaders({} as never, res as never, next);
    expect(res.removeHeader).toHaveBeenCalledWith('X-Powered-By');
    expect(headers.has('x-powered-by')).toBe(false);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(next).toHaveBeenCalledOnce();
  });

  it('the app factory disables x-powered-by before any route is served', () => {
    const factory = readFileSync(join(__dirname, '..', 'src', 'app.factory.ts'), 'utf8');
    expect(factory).toContain("app.disable('x-powered-by')");
    expect(factory.indexOf("app.disable('x-powered-by')")).toBeLessThan(factory.indexOf('app.setGlobalPrefix'));
  });
});
