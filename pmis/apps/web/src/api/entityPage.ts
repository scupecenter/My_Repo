import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { EntityRelatedGroup } from './entityRelated';

interface EntityPageLinkItem {
  link_type: string; link_name_en: string; link_name_ar?: string | null; direction: 'out' | 'in'; id: string;
  label: string; state: string | null; href: string | null;
  /** 9919: 'manual' for a hand-made link, 'derived' for a register-field link. */
  source?: 'manual' | 'derived';
  manual_link_id?: string | null;
  created_by?: string | null;
  can_delete?: boolean;
}
export interface EntityPageLinkGroup { kind: string; register_key: string | null; count: number; items: EntityPageLinkItem[] }
export interface EntityPage {
  kind: string; id: string; kind_name_en: string; kind_name_ar: string | null; label: string; state: string | null; href: string | null;
  link_total: number; link_groups: EntityPageLinkGroup[]; hidden: number; related: EntityRelatedGroup[];
  /** 9919: the manual-link switches from Settings, so the page offers only what the door allows. */
  manual_links?: { enabled: boolean; allow_delete: boolean };
}

/** GET /entities/{kind}/{id}/page: the page of any kind of record in the entity catalogue (LH-9, contract 0.15.1194). */
export const useEntityPage = (kind: string, id: string) =>
  useQuery({ queryKey: ['entity-page', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<EntityPage>(`/entities/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/page`) });

/** 9919: link this record by hand to another record (both ends must be editable by the caller). */
export const useCreateManualLink = (kind: string, id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { to_kind: string; to_id: string; reason: string }) =>
      api.post('/record-links/manual', { body: { from_kind: kind, from_id: id, ...body } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['entity-page', kind, id] }),
  });
};

/** 9919: delete a hand-made link by its row id, with a reason. */
export const useDeleteManualLink = (kind: string, id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { linkId: string; reason: string }) =>
      api.del(`/record-links/manual/${encodeURIComponent(v.linkId)}`, { body: { reason: v.reason } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['entity-page', kind, id] }),
  });
};
