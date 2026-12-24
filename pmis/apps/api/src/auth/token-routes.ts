/**
 * What a personal API token (migration 0890) may call. Deny by default: a token only reads (GET and HEAD) on the scopes it carries. The token runs as its owner,
 * so the database still decides what the owner may see; this list only narrows. Exports, downloads, files, people lists, messages and every write stay closed.
 */
const TOKEN_SCOPE_PREFIXES: Record<string, readonly string[]> = {
  'sites:read': ['/sites', '/site-master', '/site360'],
  'registers:read': ['/registers', '/custom-registers'],
  'dashboard:read': ['/dashboard', '/project-status'],
  'reports:read': ['/reports'],
  'warehouse:read': ['/warehouse'],
  'as_built:read': ['/as-built'],
  /** The BI feed (migration 1701): paged JSON datasets; the scope is held alone and only by a named owner while the feed is on. */
  'reports:bi_read': ['/bi'],
  /** The Integration feeds (migration 9575): the delta feed and the tombstones, GET-only like every token read. */
  'integrations:read': ['/integration/feeds'],
};

/** Parts of a read prefix that stay closed: file downloads, exports and anything that hands out a file. */
const READ_DENY = /\/(download|downloads|export|exports|zip|files|documents\/[^/]+\/(download|content))(\/|$)/;

/** The complete write allowlist of the Connect Mobile bearer scope (9732): briefcase sync and push registration only. */
const CONNECT_MOBILE_WRITE_PATHS: readonly string[] = [
  '/connect-mobile/sync/actions',
  '/connect-mobile/offline/replay', // 999655 item 85: offline-first replay, same bearer gate
  '/connect-mobile/push/register',
  '/connect-mobile/push/unregister',
];

export function tokenMayCall(scopes: readonly string[], method: string, path: string): boolean {
  // The one write scope: Connect Mobile sync and push registration, exact paths only. The service additionally
  // requires the bearer_write_enabled switch (off by default); every other write stays closed to tokens.
  if (method === 'POST' && scopes.includes('connect-mobile.write') && CONNECT_MOBILE_WRITE_PATHS.includes(path)) return true;
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (READ_DENY.test(path)) return false;
  return scopes.some((s) => (TOKEN_SCOPE_PREFIXES[s] ?? []).some((p) => path === p || path.startsWith(p + '/')));
}

export const TOKEN_PREFIX = 'pmt_';
/** A token is pmt_ plus 43 characters of base64url (32 random bytes). */
export const TOKEN_RE = /^pmt_[A-Za-z0-9_-]{43}$/;

/** The route path without the API prefix and the query string, for tokenMayCall. */

/** TEST2-20261218-05: decode percent-encoding once before any deny/scope test, so an encoded
 * segment (e.g. %65xport) cannot slip past READ_DENY while Express matches the decoded route.
 * A malformed encoding is left as-is; it matches no allowlisted prefix either way. */
function decodePathOnce(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

export function apiPath(originalUrl: string): string {
  const noQuery = decodePathOnce(originalUrl.split('?')[0] ?? '');
  return noQuery.replace(/^\/api\/v1(?=\/|$)/, '').replace(/^\/{2,}$/, '/').replace(/([^/])\/+$/, '$1') || '/';
}
