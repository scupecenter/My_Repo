import type { NextFunction, Request, Response } from 'express';
import { PROBLEM_BASE, problemTitle } from './problem';
import { redactPathForLog } from './redact';

/**
 * SKILLS-FIX-20261218-05: a known route with a wrong method answers a semantic
 * 405 method_not_allowed with an Allow header (RFC 9110 §15.5.6), not a
 * disguised 404; an unknown route stays 404 not_found from the problem filter.
 *
 * Nest/Express routing only matches method+path together, so without this a
 * wrong-method request on a known path falls through to the unknown-route
 * handler and the 405 branch of the problem filter never fires in real
 * routing (no controller throws MethodNotAllowedException). This middleware
 * runs before the router (registered in app.factory, after request-id,
 * security headers, maintenance and the access log) and consults the routes
 * actually registered on the Express instance — no hand-kept route table, so
 * it cannot drift from the controllers. The table is read lazily on the first
 * request (routes mount at app.init(), after the factory returns) and cached
 * until the router stack changes size.
 *
 * HEAD passes when GET is registered (Express serves it from the GET route)
 * and OPTIONS always passes (the Express router answers it itself with its
 * own Allow). Anything the extraction cannot read fails open to the router,
 * which keeps today's 404 — never a wrong 405, never a blocked valid route:
 * a path is only answered here when a registered route pattern matches it and
 * the request method is not among that path's registered methods.
 */

interface RouteEntry {
  /** Registered path pattern(s), e.g. /api/v1/sites/:id */
  paths: string[];
  /** Upper-case methods registered for the pattern; may contain ALL. */
  methods: string[];
}

interface RouterLayer {
  route?: { path?: unknown; methods?: Record<string, unknown> };
  handle?: { stack?: unknown };
  path?: unknown;
}

const CANONICAL_ORDER = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

/** The route entries registered on an Express instance (top level, plus statically mounted sub-routers). */
export function collectExpressRoutes(instance: unknown): RouteEntry[] {
  const app = instance as { router?: { stack?: unknown }; _router?: { stack?: unknown } } | null;
  const stack = app?.router?.stack ?? app?._router?.stack;
  const out: RouteEntry[] = [];
  if (Array.isArray(stack)) collectFromStack(stack as RouterLayer[], '', out);
  return out;
}

function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}

function collectFromStack(stack: RouterLayer[], prefix: string, out: RouteEntry[]): void {
  for (const layer of stack) {
    if (!layer || typeof layer !== 'object') continue;
    const route = layer.route;
    if (route && typeof route === 'object') {
      const rawPaths = Array.isArray(route.path) ? route.path : [route.path];
      const paths = rawPaths
        .filter((p): p is string => typeof p === 'string')
        .map((p) => (prefix && p !== '/' ? `${prefix}${p.startsWith('/') ? p : `/${p}`}` : prefix || p));
      const rawMethods = route.methods as unknown;
      const methods = (Array.isArray(rawMethods)
        ? rawMethods.filter((m): m is string => typeof m === 'string')
        : Object.entries((rawMethods ?? {}) as Record<string, unknown>)
          .filter(([, on]) => Boolean(on))
          .map(([m]) => m))
        // The router records an all-methods route as `_all`, not `all`.
        .map((m) => (m === '_all' ? 'ALL' : m.toUpperCase()));
      // The pattern itself is matched below; the layer's own matcher is not
      // called (it mutates the layer's params and its return shape varies).
      if (paths.length > 0 && methods.length > 0) out.push({ paths, methods });
      continue;
    }
    // A mounted sub-router (Nest mounts its router this way): follow it.
    // A plain static mount path is prepended exactly; without one the
    // nested patterns are taken as registered (Nest registers full paths,
    // prefix included), and a relative pattern simply never matches an
    // API-prefixed request path, which fails open to the router's 404.
    const nested = layer.handle?.stack;
    if (Array.isArray(nested)) {
      const mount = typeof layer.path === 'string' && !/[:*{}()]/.test(layer.path)
        ? stripTrailingSlashes(layer.path)
        : '';
      collectFromStack(nested as RouterLayer[], `${prefix}${mount}`, out);
    }
  }
}

function segments(path: string): string[] {
  return path.split('/').filter((s) => s.length > 0);
}

/** One pattern segment against one request segment. */
function segmentMatches(pattern: string, value: string): boolean {
  if (pattern.startsWith(':')) {
    // :id, :id? (optional is handled by the caller), :id(\d+) constrained.
    const constrained = /^:[A-Za-z0-9_]+\((.*)\)\??$/.exec(pattern);
    if (constrained?.[1]) {
      try {
        return new RegExp(`^(?:${constrained[1]})$`).test(value);
      } catch {
        return true; // an unreadable constraint fails open, never blocks
      }
    }
    return value.length > 0;
  }
  // Express routing is case-insensitive unless configured otherwise (it is not).
  return pattern.toLowerCase() === value.toLowerCase();
}

/** Does a registered route pattern match this request path? */
function routePatternMatches(pattern: string, path: string): boolean {
  const wanted = segments(pattern);
  const given = segments(path);
  for (let i = 0; i < wanted.length; i += 1) {
    const segment = wanted[i] as string;
    if (segment.startsWith('*')) return true; // *splat / * : the rest of the path, possibly empty
    const optional = segment.startsWith(':') && segment.endsWith('?');
    const value = given[i];
    if (value === undefined) return optional && i === wanted.length - 1;
    if (!segmentMatches(segment, value)) return false;
  }
  return given.length === wanted.length;
}

/**
 * The methods registered for this exact path, or null when no registered
 * route pattern matches it (an unknown route: the caller passes it on and
 * the problem filter answers 404 not_found).
 */
export function allowedMethodsForPath(routes: RouteEntry[], path: string): string[] | null {
  const found = new Set<string>();
  for (const route of routes) {
    // A catch-all all-methods splat is not a resource definition: Nest
    // mounts its not-found handler exactly that way (a sub-router holding
    // '*path' with _all, no mount path on the layer), and counting it
    // would make every path "known for ALL" and pass every wrong method
    // on to the 404. An exact all-methods route still counts, as does a
    // splat registered for specific methods.
    const hit = route.paths.some((pattern) =>
      !(route.methods.includes('ALL') && segments(pattern).some((s) => s.startsWith('*')))
      && routePatternMatches(pattern, path));
    if (hit) for (const method of route.methods) found.add(method);
  }
  return found.size > 0 ? [...found] : null;
}

/** The Allow header value for a known path: registered methods, plus HEAD with GET and the router's own OPTIONS. */
function allowHeaderValue(allowed: string[]): string {
  const set = new Set(allowed.filter((m) => m !== 'ALL'));
  if (set.has('GET')) set.add('HEAD');
  set.add('OPTIONS');
  const ordered = CANONICAL_ORDER.filter((m) => set.has(m));
  for (const method of set) if (!ordered.includes(method)) ordered.push(method);
  return ordered.join(', ');
}

/**
 * Middleware factory. `instance` is the Express application
 * (app.getHttpAdapter().getInstance()); `prefix` limits the check to the API
 * prefix so non-API paths are never touched.
 */
export function methodNotAllowedMiddleware(instance: unknown, prefix: string) {
  let cached: { stackSize: number; routes: RouteEntry[] } | null = null;
  const routes = (): RouteEntry[] => {
    const app = instance as { router?: { stack?: unknown[] }; _router?: { stack?: unknown[] } } | null;
    const stackSize = (app?.router?.stack ?? app?._router?.stack)?.length ?? -1;
    if (!cached || cached.stackSize !== stackSize) {
      cached = { stackSize, routes: collectExpressRoutes(instance) };
    }
    return cached.routes;
  };

  return (req: Request & { id?: string }, res: Response, next: NextFunction): void => {
    const method = (req.method ?? '').toUpperCase();
    const path = req.path ?? '';
    if (method === 'OPTIONS' || (path !== prefix && !path.startsWith(`${prefix}/`))) return next();
    const allowed = allowedMethodsForPath(routes(), path);
    if (!allowed) return next(); // unknown route: 404 not_found from the problem filter
    if (allowed.includes('ALL') || allowed.includes(method)) return next();
    if (method === 'HEAD' && allowed.includes('GET')) return next();
    const requestId = req.id ?? String(res.getHeader('X-Request-Id') ?? '');
    res.setHeader('Allow', allowHeaderValue(allowed));
    // Escape <, > and & as unicode so a reflected path or request id can never
    // break out if a client sniffs or embeds this JSON body as markup.
    res.status(405).type('application/problem+json').send(JSON.stringify({
      type: `${PROBLEM_BASE}method_not_allowed`,
      title: problemTitle('method_not_allowed'),
      status: 405,
      code: 'method_not_allowed',
      request_id: requestId,
      detail: 'The route exists, but not for this method.',
      instance: redactPathForLog(req.originalUrl),
    }).replace(/[<>&]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`));
  };
}
