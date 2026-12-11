import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10461 (migration 10461, C4-5): suggestions mode on a locked record. */
export type SuggestionKind = 'site' | 'company' | 'task' | 'snag' | 'document';
export type RecordSuggestion = { id: string; field: string; value: unknown; reason: string; status: 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'void'; suggested_at: string; suggested_by: string | null; decided_by: string | null; decided_at: string | null; decision_reason: string | null; applied_value: unknown };

export function useRecordSuggestions(kind: SuggestionKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['record-suggestions', kind, id], enabled,
    queryFn: () => api.get<{ suggestions: RecordSuggestion[] }>(`/record-suggestions/${kind}/${id}`).then((r) => r.suggestions ?? []),
  });
}

export function useCreateSuggestion(kind: SuggestionKind, id: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { field: string; value: unknown; reason: string }>({
    mutationFn: (body) => api.post(`/record-suggestions/${kind}/${id}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-suggestions'] }); },
  });
}

export function useDecideSuggestion() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; accept: boolean; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/record-suggestions/${id}/decide`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-suggestions'] }); },
  });
}

export function useWithdrawSuggestion() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/record-suggestions/${id}/withdraw`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-suggestions'] }); },
  });
}

export function usePresenceSettings() {
  return useQuery({
    queryKey: ['record-presence-settings'],
    queryFn: () => api.get<{ presence_enabled: boolean; idle_seconds: number; version: number }>('/record-suggestions/presence-settings'),
  });
}

export function useSavePresenceSettings() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { presence_enabled: boolean; idle_seconds: number; reason: string; version: number }>({
    mutationFn: ({ presence_enabled, idle_seconds, reason, version }) => api.put('/record-suggestions/presence-settings', { body: { presence_enabled, idle_seconds, reason }, headers: { 'If-Match': `"${version}"` } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-presence-settings'] }); },
  });
}
