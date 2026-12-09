import type { Notification } from '@/api/types';

export type TriageGroupBy = 'none' | 'record' | 'kind';
export type TriageLater = 'tomorrow' | 'next_sunday' | 'in_a_week';
export type TriageGroup = { key: string; kind: 'record' | 'kind' | 'all'; entity: string; items: Notification[] };

/** UX-2: split the loaded rows into groups, keeping the order of the rows (the first row of a group places it). `record` groups by what the notice is about (entity type and id; notices with no record go together), `kind` by its category. */
export function groupInbox(items: Notification[], by: TriageGroupBy): TriageGroup[] {
  if (by === 'none') return [{ key: 'all', kind: 'all', entity: '', items }];
  const out = new Map<string, TriageGroup>();
  for (const n of items) {
    const key = by === 'kind' ? `k:${n.kind}` : n.entity_type && n.entity_id ? `r:${n.entity_type}:${n.entity_id}` : 'r:none';
    const g = out.get(key) ?? { key, kind: by, entity: by === 'kind' ? n.kind : n.entity_type ?? '', items: [] };
    g.items.push(n); out.set(key, g);
  }
  return [...out.values()];
}
