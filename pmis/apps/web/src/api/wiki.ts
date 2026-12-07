import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { WikiPage, WikiPageInput, WikiPagesSettings } from './types';

/** 0.15.8042 (migration 8042, N-096): Pages, a wiki linked to sites, and its settings. */
export const useWikiSettings = () => useQuery({ queryKey: ['wiki-settings'], queryFn: () => api.get<WikiPagesSettings>('/settings/wiki-pages'), staleTime: 60_000 });
export const useSetWikiSettings = () => {
  const qc = useQueryClient();
  return useMutation<WikiPagesSettings, ApiError, { version: number; enabled: boolean; max_body: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/wiki-pages', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['wiki-settings'] }),
  });
};
export const useWikiPages = (q: string, siteId: string | null) =>
  useQuery({ queryKey: ['wiki-pages', q, siteId], queryFn: () => api.get<{ items: WikiPage[] }>('/wiki-pages', { query: { q: q.trim() || undefined, site_id: siteId ?? undefined } }).then((r) => r.items) });
export const useWikiPage = (id: string | undefined) => useQuery({ queryKey: ['wiki-page', id], enabled: !!id, queryFn: () => api.get<WikiPage>(`/wiki-pages/${id}`) });

const useWikiMutation = <V,>(fn: (v: V) => Promise<unknown>) => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, V>({ mutationFn: fn, onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki-pages'] }); void qc.invalidateQueries({ queryKey: ['wiki-page'] }); } });
};
export const useCreateWikiPage = () => useWikiMutation((b: WikiPageInput) => api.post<WikiPage>('/wiki-pages', { body: b }));
export const useUpdateWikiPage = () => useWikiMutation((b: WikiPageInput & { id: string; version: number }) => { const { id, ...body } = b; return api.put<WikiPage>(`/wiki-pages/${id}`, { body }); });
export const useHideWikiPage = () => useWikiMutation((id: string) => api.post(`/wiki-pages/${id}/hide`, { body: {} }));
