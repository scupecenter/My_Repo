/**
 * The last list address (path with its filters, sort and view) of a list screen, kept for the session, so a record page can show a breadcrumb that goes back to the
 * list exactly as it was left. Browser-session only (sessionStorage); it stores an in-app address, never a record or a result, and grants nothing.
 */
const K = 'pmis.list.last';
const read = (): Record<string, string> => { try { return JSON.parse(sessionStorage.getItem(K) ?? '{}') as Record<string, string>; } catch { return {}; } };

/** The list screen a pathname is, or null: `/sites` and `/registers/<key>` (no deeper path). */
export function listPathOf(pathname: string): string | null {
  return /^\/sites\/?$/.test(pathname) ? '/sites' : /^\/registers\/[a-z][a-z0-9_]*\/?$/.test(pathname) ? pathname.replace(/\/$/, '') : null;
}
/** The list a record page belongs to, or null: `/registers/<key>/records/<id>` and `/sites/<id>` (not `/sites/new`). */
export function listOfRecordPath(pathname: string): string | null {
  const r = /^\/registers\/([a-z][a-z0-9_]*)\/records\/[^/]+\/?$/.exec(pathname);
  if (r) return `/registers/${r[1]}`;
  return /^\/sites\/(?!new(?:\/|$))[^/]+\/?$/.test(pathname) ? '/sites' : null;
}
export function rememberList(pathname: string, search: string): void {
  const p = listPathOf(pathname);
  if (!p) return;
  const m = read();
  const next = search && search !== '?' ? search : '';
  if (m[p] === next) return;
  try { sessionStorage.setItem(K, JSON.stringify({ ...m, [p]: next })); } catch { /* storage full or blocked: the breadcrumb then goes back to the plain list */ }
}
/** The address to go back to: the list path with the filters it had, or the plain path. */
export function lastListAddress(listPath: string): string {
  const s = read()[listPath] ?? '';
  return s && /^\?[^#]*$/.test(s) ? `${listPath}${s}` : listPath;
}
