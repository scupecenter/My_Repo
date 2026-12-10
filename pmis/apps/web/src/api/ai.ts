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

/** Contract 0.15.9586: GET /ai/records/{kind}/{id} - the AI record reader: one record of any of the five kinds, read as the caller; masked field codes omitted; a hidden record is a 404. */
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
export const useAiAsk = () => useMutation<AiAnswer, ApiError, { question: string; records?: { kind: AiRecordKind; id: string }[] }>({
  mutationFn: (body) => api.post('/ai/ask', { body }),
});

/** Contract 0.15.9589: save an AI answer as a report (owner only; needs the AI mode read_write), list, delete, export (Markdown or CSV). */
export interface AiSavedAnswer { id: string; title: string; question: string; answer: string; sources: { entity: string; id: string; display: string }[]; ai_call_id: string | null; created_at: string }
export const useAiSaveAnswer = () => {
  const qc = useQueryClient();
  return useMutation<AiSavedAnswer, ApiError, { title: string; question: string; answer: string; sources: { entity: string; id: string; display: string }[]; ai_call_id?: string | null }>({
    mutationFn: (body) => api.post('/ai/answers', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ai-answers'] }); },
  });
};
export const useAiAnswers = (enabled = true) => useQuery({
  queryKey: ['ai-answers'],
  enabled,
  queryFn: () => api.get<{ total: number; items: AiSavedAnswer[] }>('/ai/answers'),
});
export const useAiDeleteAnswer = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, string>({
    mutationFn: (id) => api.del(`/ai/answers/${id}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ai-answers'] }); },
  });
};
