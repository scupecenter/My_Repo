import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** FR-2 (contract 0.15.1763): the kinds of link kept between records. Anyone signed in reads; Settings edits names, active flag and order. */
export type LinkType = components['schemas']['LinkType'];
export type LinkTypePatch = components['schemas']['LinkTypePatch'];

export const useLinkTypes = () =>
  useQuery({ queryKey: ['link-types'], staleTime: 60_000, queryFn: () => api.get<{ items: LinkType[] }>('/link-types').then((r) => r.items) });

export function useSaveLinkType() {
  const qc = useQueryClient();
  return useMutation<LinkType, ApiError, { code: string; version: number; reason: string } & LinkTypePatch>({
    mutationFn: ({ code, version, ...body }) => api.patch(`/settings/link-types/${code}`, { version, body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['link-types'] }); },
  });
}

export type RecordLinks = components['schemas']['RecordLinkList'];
/** The links of one record, both directions (contract 0.15.1763). */
export const useRecordLinks = (kind: string, id: string) =>
  useQuery({ queryKey: ['record-links', kind, id], enabled: !!kind && !!id, queryFn: () => api.get<RecordLinks>(`/record-links?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`) });
