import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SAFE = /^[A-Za-z0-9._-]{8,64}$/;

/** Gives every request an id (a safe client value or a fresh uuid) and echoes it in X-Request-Id. */
export function requestIdMiddleware(req: Request & { id?: string }, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id');
  const id = incoming && SAFE.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}

/** Plain security headers for a JSON API behind nginx. The CSP is the
 * strictest a JSON API can carry: nothing may load, frame, or submit from
 * an API response. The few HTML answers (login page, library) set their
 * own Content-Security-Policy afterwards, which replaces this one. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  // No framework fingerprint (Strix 2026-12-18): app.factory disables x-powered-by, and this
  // layer removes it again so an early error path cannot re-add it.
  res.removeHeader('X-Powered-By');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
}
