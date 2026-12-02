/**
 * LNK-S1: the merged site timeline. One list, newest first, of the Audit Log rows of the site and the events that never reach the Audit Log of
 * a site screen: a snag raised or closed, a document uploaded. Every source is read through its own endpoint, so each keeps its own rights;
 * a source the caller may not read is simply absent (the screen says so).
 */
export type TimelineKind = 'audit' | 'snag_raised' | 'snag_closed' | 'document';
export interface TimelineEvent { id: string; at: string; kind: TimelineKind; label: string; who: string | null }

type AuditIn = { id: number | string; at: string; action: string; entity_type: string; actor?: { display_name?: string | null } | null };
type SnagIn = { id: string; title?: string | null; snag_type?: { name_en?: string | null } | null; raised_at?: string | null; closed_at?: string | null };
type DocIn = { file: { id?: string; original_name: string; uploaded_at: string }; doc_code?: string };

export function buildTimeline(src: { audit?: AuditIn[]; snags?: SnagIn[]; documents?: DocIn[] }): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  for (const a of src.audit ?? []) out.push({ id: `audit:${a.id}`, at: a.at, kind: 'audit', label: `${a.action} (${a.entity_type})`, who: a.actor?.display_name ?? null });
  for (const s of src.snags ?? []) {
    const name = s.title || s.snag_type?.name_en || s.id.slice(0, 8);
    if (s.raised_at) out.push({ id: `snag-raised:${s.id}`, at: s.raised_at, kind: 'snag_raised', label: name, who: null });
    if (s.closed_at) out.push({ id: `snag-closed:${s.id}`, at: s.closed_at, kind: 'snag_closed', label: name, who: null });
  }
  for (const d of src.documents ?? []) out.push({ id: `doc:${d.file.id ?? d.file.original_name}:${d.file.uploaded_at}`, at: d.file.uploaded_at, kind: 'document', label: d.file.original_name, who: null });
  return out.filter((e) => !Number.isNaN(Date.parse(e.at))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
}
