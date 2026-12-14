import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { AiCallRow, AiConfig, AiSemanticSettings, AiSemanticState, AiState } from './types';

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

/** POST /ai/search (natural-language site search: the model maps the question to a closed filter; the API applies it as the caller and cites a sample). */
interface AiSearchAnswer extends AiAnswer { filter: { overall_status: string | null; region_id: number | null; overdue: true | null; q: string | null }; total: number }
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

/** Contract 0.15.9586: GET /ai/records/{kind}/{id} - the AI record reader: one record of any of the five kinds, read as the caller; masked field codes omitted; a hidden record is a 404. */
/** Contract 0.15.9586: GET /ai/records/{kind}/{id} - the AI record reader: one record of any of the five kinds, read as the caller behind the ai right and the kind's ai_read scope (9592); masked field codes omitted; a hidden record is a 404. */
export type AiRecordKind = 'register-record' | 'task' | 'document' | 'company' | 'warehouse-item';
export interface AiRecordField { code: string; value: string | number | boolean | null }
export interface AiRecordView { kind: AiRecordKind; id: string; display: string; fields: AiRecordField[] }
export const useAiRecord = (kind: AiRecordKind | null, id: string | null) => useQuery({
  queryKey: ['ai-record', kind, id],
  enabled: !!kind && !!id,
  queryFn: () => api.get<AiRecordView>(`/ai/records/${kind}/${id}`),
});

/** Contract 0.15.9587: the multi-record path over the AI record reader - list one kind page by page, open several records at once, count one kind; every call is capped by the record cap kept in Settings (ai.reader.max_records). */
export interface AiRecordListItem { id: string; display: string }
export interface AiRecordList { kind: AiRecordKind; items: AiRecordListItem[]; total: number; next_cursor: number | null; max_records: number }
export interface AiRecordOpenResult { records: AiRecordView[]; max_records: number }
export interface AiRecordAggregate { kind: AiRecordKind; total: number; max_records: number }
export const useAiRecordList = () => useMutation<AiRecordList, ApiError, { kind: AiRecordKind; q?: string; cursor?: number; limit?: number }>({
  mutationFn: (body) => api.post('/ai/records/list', { body }),
});
export const useAiRecordOpen = () => useMutation<AiRecordOpenResult, ApiError, { items: { kind: AiRecordKind; id: string }[] }>({
  mutationFn: (body) => api.post('/ai/records/open', { body }),
});
export const useAiRecordAggregate = () => useMutation<AiRecordAggregate, ApiError, { kind: AiRecordKind; q?: string }>({
  mutationFn: (body) => api.post('/ai/records/aggregate', { body }),
});
export const useAiAsk = () => useMutation<AiAnswer, ApiError, { question: string; records?: { kind: AiRecordKind; id: string }[]; session_id?: string; semantic?: boolean }>({
  mutationFn: (body) => api.post('/ai/ask', { body }),
});

/** Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic - the per-source doors and chunking knobs of the semantic index (reason + If-Match, like the AI configuration). */
export const useSetAiSemantic = () => {
  const qc = useQueryClient();
  return useMutation<AiSemanticState, ApiError, { version: number; settings: AiSemanticSettings; reason: string }>({
    mutationFn: ({ version, settings, reason }) => api.put('/settings/ai/semantic', { version, body: { ...settings, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};

/** Contract 0.15.9734 (migration 9734): ask memory - short multi-turn sessions for the free-form ask. A session belongs to
 *  its owner alone, lives 24 hours from its last turn (the daily sweep and any data reset wipe it) and needs the
 *  ask_memory feature switch (default off) next to ask. */
export interface AiAskSessionSummary { id: string; title: string; created_at: string; updated_at: string; expires_at: string; state?: Record<string, unknown> }
export interface AiAskTurn { seq: number; question: string; answer: string; sources: AiSource[]; created_at: string }
export interface AiAskSession extends AiAskSessionSummary { turns: AiAskTurn[] }
export const useAiAskSessions = (enabled: boolean) => useQuery({
  queryKey: ['ai-ask-sessions'], enabled, queryFn: () => api.get<AiAskSessionSummary[]>('/ai/ask/sessions'),
});
export const useAiAskCreateSession = () => {
  const qc = useQueryClient();
  return useMutation<AiAskSessionSummary, ApiError, void>({
    mutationFn: () => api.post('/ai/ask/sessions', { body: {} }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
export const useAiAskRenameSession = () => {
  const qc = useQueryClient();
  return useMutation<AiAskSessionSummary, ApiError, { id: string; title: string }>({
    mutationFn: ({ id, title }) => api.patch(`/ai/ask/sessions/${id}`, { body: { title } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
export const useAiAskDeleteSession = () => {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, string>({
    mutationFn: (id) => api.del(`/ai/ask/sessions/${id}`), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
