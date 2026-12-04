import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export type EntityKind = 'site' | 'company' | 'task' | 'snag' | 'document' | 'warehouse_item' | 'user' | 'cluster' | 'region' | 'contract';
export interface EntityRelatedGroup {
  group: 'register' | 'task' | 'snag' | 'document' | 'warehouse_movement';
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
