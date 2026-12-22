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
  block_self: boolean;
  block_duplicate: boolean;
  block_loop: boolean;
  sort_order: number;
  version: number;
  link_count: number;
}
type LinkTypePatch = { name_en?: string; name_ar?: string | null; is_active?: boolean; block_self?: boolean; block_duplicate?: boolean; block_loop?: boolean; sort_order?: number };

export const useLinkTypes = () =>
  useQuery({ queryKey: ['link-types'], staleTime: 60_000, queryFn: () => api.get<{ items: LinkType[] }>('/link-types').then((r) => r.items) });

export function useSaveLinkType() {
  const qc = useQueryClient();
  return useMutation<LinkType, ApiError, { code: string; version: number; reason: string } & LinkTypePatch>({
    mutationFn: ({ code, version, ...body }) => api.patch(`/settings/link-types/${code}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['link-types'] }); },
  });
}
