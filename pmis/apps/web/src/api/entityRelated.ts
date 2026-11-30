import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export type EntityKind = 'site' | 'company' | 'task' | 'snag' | 'document' | 'warehouse_item' | 'meeting';
export interface EntityRelatedGroup {
  group: 'register' | 'task' | 'snag' | 'document' | 'warehouse_movement' | 'meeting' | 'site';
  register_key: string | null;
  count: number;
  truncated: boolean;
  items: { id: string; title: string; state: string | null; href: string | null }[];
}

/** GET /entities/{kind}/{id}/related: the records linked to a site, company, task, snag, document or warehouse item (0.15.904). */
export const useEntityRelated = (kind: EntityKind, id: string | null | undefined) =>
  useQuery({
    queryKey: ['entity-related', kind, id], enabled: !!id,
    queryFn: () => api.get<{ groups: EntityRelatedGroup[] }>(`/entities/${kind}/${id}/related`).then((r) => r.groups),
  });

/** L-A2: one group of the same answer with all its items (up to 200), read only when "Show all" is pressed. */
export const useEntityRelatedGroup = (kind: EntityKind, id: string, group: string, registerKey: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ['entity-related', kind, id, group, registerKey], enabled,
    queryFn: () => api.get<{ groups: EntityRelatedGroup[] }>(`/entities/${kind}/${id}/related?group=${group}${registerKey ? `&register_key=${registerKey}` : ''}`).then((r) => r.groups[0] ?? null),
  });
