import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * One rich-doc block (heading, paragraph, quote, list, checklist): the shape
 * the API stores in `body` and the editor renders. Owned here, in the api
 * layer, so api and mocks never import from components.
 */
export type DocBlock =
  | { type: 'h1' | 'h2' | 'p' | 'quote'; text: string }
  | { type: 'ul' | 'ol'; items: string[] }
  | { type: 'check'; items: string[]; done: boolean[] };

export type VerificationState = 'verified' | 'due_soon' | 'overdue' | 'unverified';

export interface WikiSiteRef { id: string; site_code: string; name: string }
export interface WikiHistoryRow {
  version: number; title: string;
  changed_by: { id: string; display_name: string; employee_id: string | null } | null;
  changed_at: string;
}

export interface WikiPage {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: DocBlock[]; body_text: string;
  owner: { id: string; display_name: string } | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  verification_state: VerificationState; due_at: string;
  version: number; created_by: string | null; created_at: string; updated_at: string;
  sites: WikiSiteRef[];
  history?: WikiHistoryRow[];
}

export interface WikiSaveInput {
  parent_id?: string | null; team: string; title: string; slug?: string | null; body: DocBlock[]; owner_id?: string | null; site_ids?: string[];
}

export interface WikiPagesSettings {
  enabled: boolean; max_body: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number; can_edit: boolean; can_write: boolean;
}

/** 0.15.4250 (migration 4250, FT-08): the wiki. 0.15.8066: search and site filter, site links, history, hide, and the Pages settings. */
export const useWikiSettings = () => useQuery({ queryKey: ['wiki-settings'], queryFn: () => api.get<WikiPagesSettings>('/settings/wiki-pages'), staleTime: 60_000 });
export const useSetWikiSettings = () => {
  const qc = useQueryClient();
  return useMutation<WikiPagesSettings, ApiError, { version: number; enabled: boolean; max_body: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/wiki-pages', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['wiki-settings'] }),
  });
};

export const useWikiPages = (q?: string, siteId?: string | null) =>
  useQuery({
    queryKey: ['wiki', q ?? '', siteId ?? null],
    queryFn: () => api.get<{ items: WikiPage[] }>('/wiki', { query: { q: q?.trim() || undefined, site_id: siteId ?? undefined } }),
  });
export const useWikiStale = () => useQuery({ queryKey: ['wiki-stale'], queryFn: () => api.get<{ items: WikiPage[] }>('/wiki/stale') });
export const useWikiPage = (id: string | null) => useQuery({ queryKey: ['wiki', 'page', id], queryFn: () => api.get<WikiPage>(`/wiki/${id}`), enabled: id !== null });

export const useSaveWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<WikiPage, ApiError, { id?: string; version?: number; body: WikiSaveInput }>({
    mutationFn: ({ id, version, body }) => (id ? api.put(`/wiki/${id}`, { version, body }) : api.post('/wiki', { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki'] }); void qc.invalidateQueries({ queryKey: ['wiki-stale'] }); },
  });
};

export const useCreateWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<WikiPage, ApiError, WikiSaveInput>({
    mutationFn: (body) => api.post('/wiki', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki'] }); void qc.invalidateQueries({ queryKey: ['wiki-stale'] }); },
  });
};

export const useUpdateWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<WikiPage, ApiError, WikiSaveInput & { id: string; version: number }>({
    mutationFn: ({ id, version, ...body }) => api.put(`/wiki/${id}`, { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki'] }); void qc.invalidateQueries({ queryKey: ['wiki-stale'] }); },
  });
};

export const useHideWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; hidden: boolean }, ApiError, string>({
    mutationFn: (id) => api.post(`/wiki/${id}/hide`, { body: {} }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki'] }); void qc.invalidateQueries({ queryKey: ['wiki-stale'] }); },
  });
};

export const useVerifyWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<WikiPage, ApiError, { id: string; reverify_days?: number }>({
    mutationFn: ({ id, reverify_days }) => api.post(`/wiki/${id}/verify`, { body: { reverify_days } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['wiki'] }); void qc.invalidateQueries({ queryKey: ['wiki-stale'] }); },
  });
};
