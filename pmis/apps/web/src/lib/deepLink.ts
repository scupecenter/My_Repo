/**
 * L-A4: one address for any record, `/go/<kind>/<ids...>`. It only maps to the screen that already opens that record; the screen applies the person's rights as always.
 *   /go/site/:id                      -> /sites/:id
 *   /go/company/:id                   -> /companies/:id
 *   /go/register/:key/:id             -> /registers/:key?record=:id
 *   /go/task/:siteId/:id              -> /sites/:siteId?task=:id      (same for snag, document with ?snag= and ?doc=)
 *   /go/movement/:id                  -> /warehouse?movement=:id
 *   /go/meeting                       -> /registers/meetings   (meetings open as a register)
 */
export const DEEP_KINDS = ['site', 'company', 'register', 'task', 'snag', 'document', 'movement', 'meeting'] as const;
export type DeepKind = (typeof DEEP_KINDS)[number];
const SEG = /^[A-Za-z0-9_.:-]{1,80}$/;
const SITE_PARAM = { task: 'task', snag: 'snag', document: 'doc' } as const;

/** The in-app path for a deep link, or null when the kind or an id is not one this app knows. */
export function deepLinkTarget(kind: string, parts: string[]): string | null {
  if (kind === 'meeting' && parts.length === 0) return '/registers/meetings';
  if (!parts.length || parts.some((p) => !SEG.test(p))) return null;
  const e = encodeURIComponent;
  if (kind === 'meeting') return parts.length === 1 ? `/registers/meetings?record=${e(parts[0]!)}` : null;
  switch (kind) {
    case 'site': return parts.length === 1 ? `/sites/${e(parts[0]!)}` : null;
    case 'company': return parts.length === 1 ? `/companies/${e(parts[0]!)}` : null;
    case 'register': return parts.length === 2 ? `/registers/${e(parts[0]!)}?record=${e(parts[1]!)}` : null;
    case 'task': case 'snag': case 'document': return parts.length === 2 ? `/sites/${e(parts[0]!)}?${SITE_PARAM[kind]}=${e(parts[1]!)}` : null;
    case 'movement': return parts.length === 1 ? `/warehouse?movement=${e(parts[0]!)}` : null;
    default: return null;
  }
}

/** The shareable address of a record (the same shapes as above), for copy-link buttons. */
export const deepLinkPath = (kind: DeepKind, ...parts: string[]): string => `/go/${kind}/${parts.map(encodeURIComponent).join('/')}`;

/**
 * The shareable address of a path the app already uses for a record (what a row's link is), or the path itself when it is not one of those shapes. Used by the
 * copy-link actions so every copied record link is the one universal address.
 */
export function toDeepLink(href: string): string {
  let u: URL;
  try { u = new URL(href, 'http://x'); } catch { return href; }
  const seg = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const q = u.searchParams;
  const ok = (v: string | null): v is string => !!v && SEG.test(v);
  if (seg[0] === 'sites' && seg.length === 2 && SEG.test(seg[1]!)) {
    for (const [kind, param] of Object.entries(SITE_PARAM)) { const v = q.get(param); if (ok(v)) return deepLinkPath(kind as DeepKind, seg[1]!, v); }
    return deepLinkPath('site', seg[1]!);
  }
  if (seg[0] === 'companies' && seg.length === 2 && SEG.test(seg[1]!)) return deepLinkPath('company', seg[1]!);
  if (seg[0] === 'registers' && seg.length === 2 && SEG.test(seg[1]!)) { const v = q.get('record'); if (ok(v)) return deepLinkPath('register', seg[1]!, v); }
  if (seg[0] === 'warehouse' && seg.length === 1) { const v = q.get('movement'); if (ok(v)) return deepLinkPath('movement', v); }
  return href;
}
