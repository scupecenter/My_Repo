/**
 * What an external gateway session (migration 12708: CONTRACTOR_TEAM_LEADER / SUPPLIER_VIEWER)
 * may call. Deny by default, stricter than the guest list: an external user reaches only the
 * gateway doors (their assigned tasks/orders through external_assignments, the only isolation
 * source), their own session/profile/password and sign-out. Everything else is refused with
 * 403 external_forbidden — explicitly AI/Ask, Connect/messages, search, exports, downloads,
 * imports, registers, sites, dashboard, reports, people, settings and admin — so a route that
 * forgets its own permission check still stays closed, and region/module scope can never widen
 * what external_assignments allows. A supplier viewer is read-only even inside the gateway:
 * the only writes are sign-out and the own password change (the database door refuses a
 * supplier submission again).
 */
const READ_PATHS = new Set(['/auth/session', '/me', '/health', '/external-gateway/me/tasks']);
const READ_PREFIXES = ['/settings/ui-features', '/settings/identity', '/ui'];
const READ_PATTERNS = [/^\/external-gateway\/me\/tasks\/[0-9a-f-]{36}$/i];
const CONTRACTOR_WRITE_PATTERNS = [/^\/external-gateway\/me\/tasks\/[0-9a-f-]{36}\/submit$/i];
const WRITE_PATHS = new Set(['/auth/logout', '/auth/local/password']);

export function externalMayCall(method: string, path: string, roleCode: string): boolean {
  if (WRITE_PATHS.has(path)) return method === 'POST';
  // One workspace (carrier 2, 12730): the same external account also uses the
  // portal task workspace; its doors re-check membership (synced from the
  // identity), company suspension and the Settings switches, and the internal
  // portal admin doors stay closed. A supplier viewer stays read-only there.
  if (path === '/portal' || path.startsWith('/portal/')) {
    if (path === '/portal/admin' || path.startsWith('/portal/admin/')) return false;
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    return method === 'POST' && roleCode === 'CONTRACTOR_TEAM_LEADER';
  }
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return READ_PATHS.has(path) || READ_PATTERNS.some((re) => re.test(path))
      || READ_PREFIXES.some((p) => path === p || path.startsWith(p + '/'));
  }
  if (method === 'POST' && roleCode === 'CONTRACTOR_TEAM_LEADER') {
    return CONTRACTOR_WRITE_PATTERNS.some((re) => re.test(path));
  }
  return false;
}
