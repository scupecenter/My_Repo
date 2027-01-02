/**
 * LNK-4-CRIT: the shareable link of a saved view is `/views/<id>`. Opening it
 * resolves the view through the server (which decides, per caller, whether the
 * view may be read at all) and lands on the view's own screen with `?view_id=`
 * applied. A private view of another user, a deactivated view and a view whose
 * screen has no standalone route never leak their filters through the link.
 */
export const viewLinkPath = (id: string): string => `/views/${encodeURIComponent(id)}`;

const SCREEN_PATHS: Record<string, string> = {
  sites: '/sites',
  'sites-stream': '/sites',
  dashboard: '/dashboard',
  approvals: '/approvals',
  inbox: '/inbox',
  'my-work': '/my-work',
  'tasks-board': '/my-work',
  'daily-plan': '/my-work/daily-plan',
  'audit-log': '/audit',
  'field-changes': '/admin/logs/field-changes',
  'system-log': '/admin/logs/system',
  'library-media': '/library/media',
  'library-archive': '/library/archive',
  warehouse: '/warehouse',
  reports: '/reports',
};

/** The standalone route of a saved-view screen, or null when the screen only exists inside another page. */
export function screenPath(screenKey: string): string | null {
  const register = /^register-([a-z0-9_]{2,60})$/.exec(screenKey);
  if (register) return `/registers/${register[1]}`;
  if (/^site-master-[a-z0-9_-]{1,60}$/.test(screenKey)) return '/sites';
  return SCREEN_PATHS[screenKey] ?? null;
}

/** Where a resolved view link lands: its screen with the view applied, or null when not linkable. */
export function viewLanding(screenKey: string, id: string): string | null {
  const path = screenPath(screenKey);
  return path ? `${path}?view_id=${encodeURIComponent(id)}` : null;
}
