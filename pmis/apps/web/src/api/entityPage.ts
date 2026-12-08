import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { EntityRelatedGroup } from './entityRelated';

/** A related group with the LH-9 counts; null when the group is not a kind of the catalogue (nothing to say about its due dates). */
export type EntityPageRelatedGroup = EntityRelatedGroup & { open: number | null; overdue: number | null; last_activity: string | null };

export interface EntityPageLinkItem { link_type: string; link_name_en: string; link_name_ar?: string | null; direction: 'out' | 'in'; id: string; label: string; state: string | null; href: string | null }
export interface EntityPageLinkGroup { kind: string; register_key: string | null; count: number; open: number; overdue: number; last_activity: string | null; items: EntityPageLinkItem[] }
export interface EntityPage {
  kind: string; id: string; kind_name_en: string; kind_name_ar: string | null; label: string; state: string | null; href: string | null;
  link_total: number; link_groups: EntityPageLinkGroup[]; hidden: number; related: EntityPageRelatedGroup[];
}

/** GET /entities/{kind}/{id}/page: the page of any kind of record in the entity catalogue (LH-9, contract 0.15.1194). */
export const useEntityPage = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-page', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<EntityPage>(`/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/page`) });
