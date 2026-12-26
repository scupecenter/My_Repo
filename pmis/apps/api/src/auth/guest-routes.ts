/**
 * What a guest account (migration 0872) may call. Deny by default: a guest reads, never writes. The database already limits what a guest can see
 * (role GUEST, profile guest_view, chosen regions and modules); this list is a second lock in front of it, so a route that forgets its own permission check
 * still stays closed to a guest.
 *
 * Reads: the session and the profile screen, the project data screens (sites, Site Master, registers, dashboard, reports, project status) and the
 * shell lookups those screens need (regions, UI settings). Writes: only sign-out and the password change of the guest's own account.
 * Everything else is refused with 403 guest_read_only: people, messages, announcements, exports and downloads, imports, settings, logs, admin.
 */
const READ_PREFIXES = [
  '/auth/session', '/me', '/regions', '/ui', '/health',
  '/sites', '/site-master', '/site360', '/registers', '/dashboard', '/reports', '/project-status', '/warehouse', '/as-built',
  '/notifications/unread-count', '/connect-mobile/interface', '/nav-layout', '/settings/nav-layout', '/settings/ui-features', '/settings/identity',
];
const WRITE_PATHS = new Set(['/auth/logout', '/auth/local/password']);
/** Parts of a read prefix that stay closed: file downloads, exports, the people lists and anything that is a write in disguise. */
const READ_DENY = [/\/(download|downloads|export|exports|zip|files|documents\/[^/]+\/(download|content))(\/|$)/, /^\/me\/announcements/, /^\/me\/messages/];

export function guestMayCall(method: string, path: string): boolean {
  if (method === 'POST' || method === 'DELETE' || method === 'PUT' || method === 'PATCH') return WRITE_PATHS.has(path);
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') return false;
  if (READ_DENY.some((re) => re.test(path))) return false;
  return READ_PREFIXES.some((p) => path === p || path.startsWith(p + '/') || path.startsWith(p + '?'));
}

/** The route path without the API prefix and the query string, for guestMayCall. */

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

/**
 * What a contractors/vendors portal account (migration 12730) may call. Deny by
 * default: the one workspace (/portal/* except the internal admin doors), its
 * own session/profile reads, sign-out and its own password change. The portal
 * doors re-check membership, suspension and the Settings switches; this list
 * is the second lock so an internal route that forgets its permission check
 * still stays closed to an external account.
 */
const PORTAL_READ_PREFIXES = ['/auth/session', '/me', '/health', '/settings/ui-features', '/settings/identity', '/ui'];
export function portalMayCall(method: string, path: string): boolean {
  if (path === '/portal/admin' || path.startsWith('/portal/admin/')) return false;
  if (path === '/portal' || path.startsWith('/portal/')) return true;
  // The same account's assigned tasks/orders door (carrier 1, 12708): the
  // gateway doors re-check the external identity and external_assignments,
  // so a portal-only member gains nothing here.
  if (path === '/external-gateway/me/tasks' || /^\/external-gateway\/me\/tasks\/[0-9a-f-]{36}(\/submit)?$/i.test(path)) {
    return method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || (method === 'POST' && path.endsWith('/submit'));
  }
  if (method === 'POST' && (path === '/auth/logout' || path === '/auth/local/password' || path === '/auth/local/step-up')) return true;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') return false;
  if (/^\/me\/(announcements|messages)/.test(path)) return false;
  return PORTAL_READ_PREFIXES.some((p) => path === p || path.startsWith(p + '/'));
}
