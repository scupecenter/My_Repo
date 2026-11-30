/**
 * L-A4: one address for any record, `/go/<kind>/<ids...>`. It only maps to the screen that already opens that record; the screen applies the person's rights as always.
 *   /go/site/:id                      -> /sites/:id
 *   /go/company/:id                   -> /companies/:id
 *   /go/register/:key/:id             -> /registers/:key?record=:id
 *   /go/task/:siteId/:id              -> /sites/:siteId?task=:id      (same for snag, document with ?snag= and ?doc=)
 *   /go/movement/:id                  -> /warehouse?movement=:id
 */
export const DEEP_KINDS = ['site', 'company', 'register', 'task', 'snag', 'document', 'movement'] as const;
export type DeepKind = (typeof DEEP_KINDS)[number];
const SEG = /^[A-Za-z0-9_.:-]{1,80}$/;
const SITE_PARAM = { task: 'task', snag: 'snag', document: 'doc' } as const;

/** The in-app path for a deep link, or null when the kind or an id is not one this app knows. */
export function deepLinkTarget(kind: string, parts: string[]): string | null {
  if (!parts.length || parts.some((p) => !SEG.test(p))) return null;
  const e = encodeURIComponent;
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
