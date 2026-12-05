import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { DocBlock } from '@/components/RichDocEditor';

export type VerificationState = 'verified' | 'due_soon' | 'overdue' | 'unverified';

export interface WikiPage {
  id: string; parent_id: string | null; team: string; title: string; slug: string;
  body: DocBlock[]; body_text: string;
  owner: { id: string; display_name: string } | null;
  last_verified_at: string | null; verified_by: string | null; reverify_days: number;
  verification_state: VerificationState; due_at: string;
  version: number; created_by: string | null; created_at: string; updated_at: string;
}

export interface WikiSaveInput {
  parent_id?: string | null; team: string; title: string; slug?: string | null; body: DocBlock[]; owner_id?: string | null;
}

export const useWikiPages = () => useQuery({ queryKey: ['wiki'], queryFn: () => api.get<{ items: WikiPage[] }>('/wiki') });
export const useWikiStale = () => useQuery({ queryKey: ['wiki-stale'], queryFn: () => api.get<{ items: WikiPage[] }>('/wiki/stale') });
export const useWikiPage = (id: string | null) => useQuery({ queryKey: ['wiki', id], queryFn: () => api.get<WikiPage>(`/wiki/${id}`), enabled: id !== null });

export const useSaveWikiPage = () => {
  const qc = useQueryClient();
  return useMutation<WikiPage, ApiError, { id?: string; version?: number; body: WikiSaveInput }>({
    mutationFn: ({ id, version, body }) => (id ? api.put(`/wiki/${id}`, { version, body }) : api.post('/wiki', { body })),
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
