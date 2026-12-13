import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-2 (contract 0.15.922): the kinds of link kept between records. Anyone signed in reads; Settings edits names, active flag and order. */
export interface LinkType {
  code: string;
  name_en: string;
  name_ar: string | null;
  from_kind: string;
  to_kind: string;
  source: string;
  is_active: boolean;
  sort_order: number;
  version: number;
  link_count: number;
}
type LinkTypePatch = { name_en?: string; name_ar?: string | null; is_active?: boolean; sort_order?: number };

export const useLinkTypes = () =>
  useQuery({ queryKey: ['link-types'], staleTime: 60_000, queryFn: () => api.get<{ items: LinkType[] }>('/link-types').then((r) => r.items) });

export function useSaveLinkType() {
  const qc = useQueryClient();
  return useMutation<LinkType, ApiError, { code: string; version: number; reason: string } & LinkTypePatch>({
    mutationFn: ({ code, version, ...body }) => api.patch(`/settings/link-types/${code}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['link-types'] }); },
  });
}

type RecordLinks = Array<{
  link_type: string;
  link_name_en: string;
  link_name_ar: string | null;
  type_order: string;
  direction: 'out' | 'in';
  source_ref: string | null;
  kind: string;
  id: string;
  label: string | null;
  state: string | null;
  site_id: string | null;
  region_id: number | null;
  register_key: string | null;
  is_global: boolean;
  module_key: string | null;
  href: string | null;
}>;
/** The links of one record, both directions (contract 0.15.922). */
export const useRecordLinks = (kind: string, id: string) =>
  useQuery({ queryKey: ['record-links', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<RecordLinks>(`/record-links?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`) });
