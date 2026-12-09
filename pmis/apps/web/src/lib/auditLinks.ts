/**
 * ML-03: where an Audit Log row points. Pure and read-only: the link is built from what the row already carries (site id, entity type and id, the register key
 * kept in the before/after snapshot). A row that does not name enough gets no link (never a guessed or dead one). Whether the caller may open the target is
 * decided by the target page, as for any other link.
 */
export type AuditLinkRow = {
  entity_type: string; entity_id?: string | null; site_id?: string | null;
  before?: Record<string, unknown> | null; after?: Record<string, unknown> | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const KEY = /^[a-z][a-z0-9_]{0,63}$/;

const pick = (r: AuditLinkRow, k: string): unknown => (r.after && r.after[k] != null ? r.after[k] : r.before ? r.before[k] : undefined);

/** `/sites/<site_id>` of the row, or null. */
export function auditSiteHref(r: AuditLinkRow): string | null {
  if (isId(r.site_id)) return `/sites/${r.site_id}`;
  if (r.entity_type === 'site' && isId(r.entity_id)) return `/sites/${r.entity_id}`;
  return null;
}

/** The record the row is about: a register record, a task or a snag, a document or a site. */
export function auditEntityHref(r: AuditLinkRow): string | null {
  const id = r.entity_id;
  if (!isId(id)) return null;
  switch (r.entity_type) {
    case 'site': return `/sites/${id}`;
    case 'register_record': {
      const key = pick(r, 'register_key');
      return typeof key === 'string' && KEY.test(key) ? `/registers/${key}?record=${id}` : null;
    }
    case 'task': return isId(r.site_id) ? `/sites/${r.site_id}?task=${id}` : null;
    case 'snag': return isId(r.site_id) ? `/sites/${r.site_id}?snag=${id}` : null;
    case 'document': case 'document_slot': return isId(r.site_id) ? `/sites/${r.site_id}?doc=${id}` : null;
    default: return null;
  }
}
