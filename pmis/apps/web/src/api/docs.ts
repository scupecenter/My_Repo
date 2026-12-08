import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, api, type ApiError } from './client';
import type { DocBlock } from '@/components/RichDocEditor';

export interface DocPage {
  id: string; title: string; site_id: string | null; task_id: string | null;
  register_key: string | null; record_id: string | null;
  body: DocBlock[]; body_text: string; version: number;
  /** The raw link token: present only in the response of the share call that minted it. */
  share_token: string | null;
  share_enabled: boolean;
  /** True when the caller may mint or revoke the share link (doc creator or System Admin). */
  can_share: boolean;
  created_by: string | null; created_at: string; updated_at: string;
}

export interface DocListItem {
  id: string; title: string; site_id: string | null; task_id: string | null;
  register_key: string | null; record_id: string | null;
  version: number; comments: number; editors: number; updated_at: string;
}

export interface DocComment {
  id: string; doc_id: string; anchor_text: string; anchor_start: number; anchor_end: number;
  body: string; author_id: string | null; mentions: string[]; resolved: boolean;
  resolved_at: string | null; resolved_by: string | null; created_at: string;
}

export interface DocEditor { id: string; display_name: string; employee_id: string | null; since: string }

export interface DocSaveInput {
  title: string; site_id?: string | null; task_id?: string | null;
  register_key?: string | null; record_id?: string | null; body: DocBlock[];
}

export const useDocs = () => useQuery({ queryKey: ['docs'], queryFn: () => api.get<{ items: DocListItem[] }>('/docs') });
export const useDoc = (id: string | null, share?: string) => useQuery({
  queryKey: ['docs', id, share ?? null],
  queryFn: () => api.get<{ page: DocPage; comments: DocComment[]; editors: DocEditor[] }>(`/docs/${id}`, { query: share ? { share } : {} }),
  enabled: id !== null,
});

export const useSaveDoc = () => {
  const qc = useQueryClient();
  return useMutation<DocPage, ApiError, { id?: string; version?: number; body: DocSaveInput }>({
    mutationFn: ({ id, version, body }) => (id ? api.put(`/docs/${id}`, { version, body }) : api.post('/docs', { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['docs'] }); },
  });
};

export const useAddDocComment = (docId: string) => {
  const qc = useQueryClient();
  return useMutation<DocComment, ApiError, { anchor_text: string; anchor_start: number; anchor_end: number; body: string }>({
    mutationFn: (body) => api.post(`/docs/${docId}/comments`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['docs', docId] }); },
  });
};

export const useResolveDocComment = (docId: string) => {
  const qc = useQueryClient();
  return useMutation<DocComment, ApiError, { commentId: string; resolved: boolean }>({
    mutationFn: ({ commentId, resolved }) => api.put(`/docs/${docId}/comments/${commentId}/resolved`, { body: { resolved } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['docs', docId] }); },
  });
};

export const useDocTextToTask = (docId: string) => {
  const qc = useQueryClient();
  return useMutation<{ checklist_item_id: string; task_id: string; label: string }, ApiError, { task_id?: string | null; text: string }>({
    mutationFn: (body) => api.post(`/docs/${docId}/text-to-task`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['docs', docId] }); },
  });
};

export const useDocShare = (docId: string) => {
  const qc = useQueryClient();
  return useMutation<DocPage, ApiError, { enabled: boolean }>({
    mutationFn: (body) => api.post(`/docs/${docId}/share`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['docs', docId] }); },
  });
};

export const useDocPresencePing = (docId: string | null, active: boolean) => useQuery({
  queryKey: ['docs-presence', docId],
  queryFn: () => api.post(`/docs/${docId}/presence`, {}),
  enabled: docId !== null && active,
  refetchInterval: 30_000,
});

export const docPdfUrl = (id: string, share?: string) => `${API_BASE}/docs/${id}/pdf${share ? `?share=${encodeURIComponent(share)}` : ''}`;
export const docShareUrl = (id: string, token: string) => `${window.location.origin}/docs/${id}?share=${encodeURIComponent(token)}`;
