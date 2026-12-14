import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Knowledge Base, SOP wiki (N-135, contract 0.15.2730). Rights are decided by the server: the screen only shows what the answers say. */
type S = components['schemas'];
export type KbArticleSummary = S['KbArticleSummary'];
export type KbArticle = S['KbArticle'];
export type KbArticleInput = S['KbArticleInput'];
export type KbList = S['KbList'];
export type KbRevision = S['KbRevision'];
export type KbSettings = S['KbSettings'];
export type KbSettingsInput = S['KbSettingsInput'];
export type KbStatus = KbArticleSummary['status'];
export type KbGovernanceSettings = S['KbGovernanceSettings'];
export type KbGovernanceSettingsInput = S['KbGovernanceSettingsInput'];
export type KbGovernanceVerdict = S['KbGovernanceVerdict'];
export type KbGovernanceCitable = S['KbGovernanceCitable'];
export type KbGovernanceDeindex = S['KbGovernanceDeindex'];

export const KB_KEY = ['knowledge-base'] as const;
export interface KbFilters { q?: string; route?: string; category?: string; status?: KbStatus }

/** The module switch and the Help button flag. Read by everyone; the Help links only ask for pages when it is on. */
export const useKbSettings = () => useQuery({ queryKey: [...KB_KEY, 'settings'], staleTime: 60_000, queryFn: () => api.get<KbSettings>('/settings/knowledge-base') });

export const useKbList = (f: KbFilters, enabled = true) =>
  useQuery({ queryKey: [...KB_KEY, 'list', f], enabled, queryFn: () => api.get<KbList>('/knowledge-base/articles', { query: { ...f } }) });

export const useKbArticle = (id: string | null) =>
  useQuery({ queryKey: [...KB_KEY, 'article', id], enabled: !!id, queryFn: () => api.get<KbArticle>(`/knowledge-base/articles/${id}`) });

export const useKbRevisions = (id: string | null, enabled: boolean) =>
  useQuery({ queryKey: [...KB_KEY, 'revisions', id], enabled: !!id && enabled, queryFn: () => api.get<{ items: KbRevision[] }>(`/knowledge-base/articles/${id}/revisions`).then((r) => r.items) });

/** Create, change, publish or archive, and attach or remove a file. Every call carries a reason; a change carries the page version as If-Match. */
export function useKbOps() {
  const qc = useQueryClient();
  const opts = { onSettled: () => void qc.invalidateQueries({ queryKey: KB_KEY }) };
  return {
    create: useMutation<KbArticle, ApiError, KbArticleInput>({ mutationFn: (body) => api.post('/knowledge-base/articles', { body }), ...opts }),
    update: useMutation<KbArticle, ApiError, { id: string; version: number; body: KbArticleInput }>({
      mutationFn: ({ id, version, body }) => api.put(`/knowledge-base/articles/${id}`, { version, body }), ...opts }),
    setStatus: useMutation<KbArticle, ApiError, { id: string; version: number; status: KbStatus; reason: string }>({
      mutationFn: ({ id, version, status, reason }) => api.post(`/knowledge-base/articles/${id}/status`, { version, body: { status, reason } }), ...opts }),
    attach: useMutation<KbArticle, ApiError, { id: string; file_id: string; reason: string }>({
      mutationFn: ({ id, file_id, reason }) => api.post(`/knowledge-base/articles/${id}/files`, { body: { file_id, reason } }), ...opts }),
    detach: useMutation<KbArticle, ApiError, { id: string; file_id: string; reason: string }>({
      mutationFn: ({ id, file_id, reason }) => api.del(`/knowledge-base/articles/${id}/files/${file_id}`, { query: { reason } }), ...opts }),
  };
}

export const useSetKbSettings = () => {
  const qc = useQueryClient();
  return useMutation<KbSettings, ApiError, KbSettingsInput & { version: number }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/knowledge-base', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KB_KEY }),
  });
};

/** Knowledge governance for AI sources: stored settings, the citable gate and the de-index list. */
export const useKbGovernanceSettings = () => useQuery({ queryKey: [...KB_KEY, 'governance-settings'], staleTime: 60_000, queryFn: () => api.get<KbGovernanceSettings>('/settings/knowledge-governance') });
export const useKbCitable = () => useQuery({ queryKey: [...KB_KEY, 'governance-citable'], queryFn: () => api.get<KbGovernanceCitable>('/knowledge-base/governance/citable') });
export const useKbDeindex = (enabled = true) => useQuery({ queryKey: [...KB_KEY, 'governance-deindex'], enabled, retry: false, queryFn: () => api.get<KbGovernanceDeindex>('/knowledge-base/governance/deindex') });
export const useSetKbGovernanceSettings = () => {
  const qc = useQueryClient();
  return useMutation<KbGovernanceSettings, ApiError, KbGovernanceSettingsInput & { version: number }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/knowledge-governance', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KB_KEY }),
  });
};
