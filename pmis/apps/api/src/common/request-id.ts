import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { applySecurityHeaders, DEFAULT_HTTP_SECURITY, type HttpSecuritySettings } from '../security/http-security';

const SAFE = /^[A-Za-z0-9._-]{8,64}$/;

/** Gives every request an id (a safe client value or a fresh uuid) and echoes it in X-Request-Id. */
export function requestIdMiddleware(req: Request & { id?: string }, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id = incoming && SAFE.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Plain security headers for a JSON API behind nginx, plus SEC27-05 Permissions-Policy and COOP/COEP/CORP from the settings. */
export function makeSecurityHeaders(settings: HttpSecuritySettings = DEFAULT_HTTP_SECURITY) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    // Strictest CSP a JSON API can carry; HTML answers set their own afterwards, replacing this one.
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    applySecurityHeaders(res, settings, req.path ?? req.url ?? '/');
    next();
  };
}

export const securityHeaders = makeSecurityHeaders();
