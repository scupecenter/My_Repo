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
export const useClearAiKey = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { provider: 'local' | 'external'; reason: string }>({
    mutationFn: (body) => api.post('/settings/ai/key/clear', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
/** POST /settings/ai/test: one fixed message to the provider as saved (works while AI is off). `error` is a short code. */
export interface AiTestResult { ok: boolean; provider: 'local' | 'external'; model: string; ms: number; error?: string }
export const useTestAiConnection = () => useMutation<AiTestResult, ApiError, { provider: 'local' | 'external' }>({
  mutationFn: (body) => api.post('/settings/ai/test', { body }),
});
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

/** POST /ai/search (natural-language site search: the model maps the question to a closed filter; the API applies it as the caller and cites a sample). */
export interface AiSearchAnswer extends AiAnswer { filter: { overall_status: string | null; region_id: number | null; overdue: true | null; q: string | null }; total: number }
export const useAiSearch = () => useMutation<AiSearchAnswer, ApiError, { question: string }>({
  mutationFn: (body) => api.post('/ai/search', { body }),
});

/** POST /ai/data-quality (deterministic candidate findings among visible sites; the model writes the suggestions; the flagged sites are the sources). */
export const useAiDataQuality = () => useMutation<AiAnswer, ApiError, { scope: 'sites' }>({
  mutationFn: (body) => api.post('/ai/data-quality', { body }),
});

/** POST /ai/doc-reading (one image, vision model, fields out; the upload is the source; nothing is stored). */
export const useAiDocReading = () => useMutation<AiAnswer, ApiError, { filename: string; mime: 'image/jpeg' | 'image/png' | 'image/webp'; content_base64: string; instruction?: string }>({
  mutationFn: (body) => api.post('/ai/doc-reading', { body }),
});

/** 0.15.2020 (migration 2020): the AI write side. Off by default; the model only proposes, the asker approves, the existing services run it as that person. */
export const WRITE_SCOPES = ['draft_records', 'comments', 'status_moves', 'documents'] as const;
export type AiWriteScope = (typeof WRITE_SCOPES)[number];
export interface AiWriteConfig { enabled: boolean; scopes: Record<AiWriteScope, { enabled: boolean; approval_required: boolean }>; per_user_daily_writes: number; global_daily_writes: number; second_approver?: boolean }
export interface AiWriteState {
  can_write: boolean; scopes: Record<string, boolean>; can_edit: boolean; second_approver?: boolean;
  write?: AiWriteConfig; access?: 'off' | 'read' | 'read_write'; version?: number; has_key?: Record<string, boolean>; usage?: { today: number; mine_today: number };
}
export interface AiWriteRequest {
  id: string; scope: AiWriteScope; kind: string; status: 'proposed' | 'running' | 'applied' | 'failed' | 'rejected'; approval_required: boolean;
  target?: Record<string, unknown>; payload?: Record<string, unknown>; dry_run?: Record<string, unknown>; error_code?: string | null; created_at?: string; mine?: boolean; second_approved?: boolean;
}
export const useAiWriteState = () => useQuery({ queryKey: ['ai-write'], queryFn: () => api.get<AiWriteState>('/ai/write') });
/** Contract 0.15.9587 (migration 9587): the per-call record cap of the AI multi-record path, kept in Settings (ai.reader.max_records). */
export interface AiReaderState { max_records: number | null; updated_at?: string | null; updated_by?: unknown; version?: number; can_edit?: boolean }
export const useAiReaderState = () => useQuery({ queryKey: ['ai-reader'], queryFn: () => api.get<AiReaderState>('/ai/reader') });
export const useSetAiReader = () => {
  const qc = useQueryClient();
  return useMutation<AiReaderState, ApiError, { version: number; max_records: number; reason: string }>({
    mutationFn: ({ version, max_records, reason }) => api.put('/settings/ai/reader', { version, body: { max_records, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-reader'] }); },
  });
};
export const useSetAiWrite = () => {
  const qc = useQueryClient();
  return useMutation<AiWriteState, ApiError, { version: number; config: AiWriteConfig; reason: string }>({
    mutationFn: ({ version, config, reason }) => api.put('/settings/ai/write', { version, body: { ...config, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write'] }); },
  });
};
export const useSetAiWriteKey = () => {
  const qc = useQueryClient();
  return useMutation<AiWriteState, ApiError, { scope: AiWriteScope; key: string; reason: string }>({
    mutationFn: (body) => api.put('/settings/ai/write/key', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write'] }); },
  });
};
export const useAiWriteRequests = (pending = false) => useQuery({ queryKey: ['ai-write-requests', pending], queryFn: () => api.get<{ items: AiWriteRequest[] }>('/ai/write/requests', { query: pending ? { pending: '1' } : undefined }) });
export const useAiWritePropose = () => {
  const qc = useQueryClient();
  return useMutation<AiWriteRequest, ApiError, { scope: AiWriteScope; client_id: string; instruction: string; target: Record<string, string> }>({
    mutationFn: (body) => api.post('/ai/write/propose', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write-requests'] }); },
  });
};
export const useAiWriteDecide = (action: 'approve' | 'reject' | 'second') => {
  const qc = useQueryClient();
  return useMutation<AiWriteRequest, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.post(`/ai/write/requests/${id}/${action}`, { body: {} }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write-requests'] }); },
  });
};
