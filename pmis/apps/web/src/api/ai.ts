import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { AiCallRow, AiConfig, AiState } from './types';

/** 0.15.1661 (migration 1661): the AI connection (Settings > AI), access off by default; a provider key is write-only; the calls page is the per-use audit. */
export const useAiState = () => useQuery({ queryKey: ['ai-config'], queryFn: () => api.get<AiState>('/settings/ai') });
export const useSetAiConfig = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { version: number; config: AiConfig; reason: string }>({
    mutationFn: ({ version, config, reason }) => api.put('/settings/ai', { version, body: { ...config, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
export const useSetAiKey = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { provider: 'local' | 'external'; key: string; reason: string }>({
    mutationFn: (body) => api.put('/settings/ai/key', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
export const useAiCalls = (enabled: boolean) => useQuery({
  queryKey: ['ai-calls'], enabled, queryFn: () => api.get<{ items: AiCallRow[] }>('/settings/ai/calls'),
});

/** The citations spec: one record an answer used. */
export interface AiSource { entity: string; id: string; display: string }
/** A feature answer: the call id (the audit row), the draft text and its sources. */
export interface AiAnswer { id: string; text: string; sources: AiSource[] }

/** Contract 0.15.1661+: POST /ai/draft-text (the draft feature; the door enforces mode, switches, right and caps). */
export const useAiDraftText = () => useMutation<AiAnswer, ApiError, { site_id: string; instruction?: string }>({
  mutationFn: (body) => api.post('/ai/draft-text', { body }),
});

/** POST /ai/summarize (the summarize feature: the task status of one site, cited). */
export const useAiSummarize = () => useMutation<AiAnswer, ApiError, { site_id: string }>({
  mutationFn: (body) => api.post('/ai/summarize', { body }),
});
