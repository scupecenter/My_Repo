import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import {
  MOBILE_AI_SURFACE, mobileAiSummaryView, mobileSpeechSavePlan,
} from '../../../connectmobile/src/ai-mobile';
import type { AiSemanticSettings, AiSemanticState, AiVisualInspection, AiVisualSettings, AiVisualState, AiVisualStats, AiCallRow, AiConfig, AiState } from './types';

/** 0.15.1661 (migration 1661): the AI connection (Settings > AI), access off by default; a provider key is write-only; the calls page is the per-use audit. */
export const useAiState = () => useQuery({ queryKey: ['ai-config'], queryFn: () => api.get<AiState>('/settings/ai') });
/** Packages 13/38/43 catalog surface: tab 4 entries + every provider preset (Bedrock/Vertex included), presence only. */
export interface AiCatalog {
  surface: 'catalog'; tab: 4; label_en: string; label_ar: string;
  connectors: { id: string; package: number; tab: 4; default_enabled: false; settings_key: string; screen: string }[];
  provider_presets: { key: string; kind: 'local' | 'external'; style: string; endpoint_url: string; region?: string; vertex_location?: string }[];
  access: string; enabled: boolean; has_key: { local: boolean; external: boolean };
}
export const useAiCatalog = () => useQuery({ queryKey: ['ai-catalog'], queryFn: () => api.get<AiCatalog>('/settings/ai/catalog') });
/** Mobile AI summary (packages 13/38/43): state and key presence only, shaped by the one mobile view. */
export const useAiMobileSummary = () => useQuery({
  queryKey: ['ai-mobile-summary'], retry: false,
  queryFn: async () => mobileAiSummaryView(await api.get<Parameters<typeof mobileAiSummaryView>[0]>(MOBILE_AI_SURFACE.summary.path)),
});
/** Packages 13/38/43 Report Center rows: live state and usage, no secret, no prompt text. */
export interface AiReportCenter {
  surface: 'report_center';
  rows: { connector: string; package: number; tab: 4; provider: 'local' | 'external'; access: string; enabled: boolean; has_key: boolean; has_embeddings_key: boolean; fingerprint: string | null }[];
  usage: unknown; features: Record<string, boolean>;
}
export const useAiReportCenter = () => useQuery({ queryKey: ['ai-report-center'], queryFn: () => api.get<AiReportCenter>('/settings/ai/report-center') });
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
/** 12411: delete the sealed provider key (the embeddings key slot is untouched). */
export const useClearAiKey = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { provider: 'local' | 'external'; reason: string }>({
    mutationFn: (body) => api.post('/settings/ai/key/clear', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
/** 12411: the independent sealed embeddings key slot (set/replace, clear, test). */
export const useSetAiEmbeddingsKey = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { provider: 'local' | 'external'; key: string; reason: string }>({
    mutationFn: (body) => api.put('/settings/ai/embeddings-key', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
export const useClearAiEmbeddingsKey = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { provider: 'local' | 'external'; reason: string }>({
    mutationFn: (body) => api.post('/settings/ai/embeddings-key/clear', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
interface AiEmbeddingsTestResult { ok: true; provider: 'local' | 'external'; model: string; source: string; dimensions: number; ms: number }
export const useTestAiEmbeddings = () => useMutation<AiEmbeddingsTestResult, ApiError, { provider: 'local' | 'external'; fingerprint: string }>({
  mutationFn: (body) => api.post('/settings/ai/embeddings/test', { body }),
});
export interface AiTestResult { ok: true; provider: 'local' | 'external'; style: string; model: string; ms: number }
export const useTestAiConnection = () => useMutation<AiTestResult, ApiError, { provider: 'local' | 'external'; fingerprint: string }>({
  mutationFn: (body) => api.post('/settings/ai/test', { body }),
});
/** 12411: the saved provider's own model list (discovery), when it offers one. */
interface AiDiscoverResult { ok: true; provider: 'local' | 'external'; style: string; models: string[]; catalogue: { id: string; name: string; owner: string; context_tokens: number | null; capabilities: string[]; status: string }[]; conflicts: { id: string; field: string; kept: string; rejected: string }[]; pages: number; truncated: boolean; applied: unknown; fingerprint: string; ms: number }
export const useDiscoverAiModels = () => useMutation<AiDiscoverResult, ApiError, { provider: 'local' | 'external'; fingerprint: string }>({
  mutationFn: (body) => api.post('/settings/ai/discover-models', { body }),
});
export const useDeleteAiConfig = () => {
  const qc = useQueryClient();
  return useMutation<AiState, ApiError, { reason: string }>({
    mutationFn: (body) => api.post('/settings/ai/delete-config', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
export const useTestAiSpeech = () => useMutation<{ ok: true; provider: 'local' | 'external'; model: string; ms: number }, ApiError, { provider: 'local' | 'external'; fingerprint: string }>({
  mutationFn: (body) => api.post('/settings/ai/speech/test', { body }),
});
export const useAiTranscribe = () => useMutation<{ text: string; language: string | null; meeting_id: string | null; voice_note_id: string | null; persisted: { voice_note: unknown; meeting_artifact: unknown; voice_note_truncated: boolean } }, ApiError, { audio_base64: string; file_name?: string; content_type?: string; language?: string; translate?: boolean; meeting_id?: string; voice_note_id?: string; consent_all_participants?: boolean }>({
  mutationFn: (body) => {
    const plan = mobileSpeechSavePlan({
      meetingId: body.meeting_id, voiceNoteId: body.voice_note_id,
      consentAllParticipants: body.consent_all_participants,
    });
    if ((body.meeting_id || body.voice_note_id) && !plan.save) {
      return Promise.reject(new Error(plan.reason ?? 'consent_required'));
    }
    return api.post(MOBILE_AI_SURFACE.transcribe.path, { body });
  },
});
export const useAiSynthesize = () => useMutation<{ audio_base64: string; content_type: string }, ApiError, { text: string; voice?: string }>({
  mutationFn: (body) => api.post(MOBILE_AI_SURFACE.synthesize.path, { body }),
});
export const useAiTranslate = () => useMutation<{ text: string; target_language: string }, ApiError, { text: string; target_language: string }>({
  mutationFn: (body) => api.post(MOBILE_AI_SURFACE.translate.path, { body }),
});
export const useAiCalls = (enabled: boolean) => useQuery({
  queryKey: ['ai-calls'], enabled, queryFn: () => api.get<{ items: AiCallRow[] }>('/settings/ai/calls'),
});

/** The citations spec: one record an answer used. */
interface AiSource { entity: string; id: string; display: string; href?: string }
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

/** POST /ai/doc-reading (one image or, with doc_pdf on, one PDF of up to 50 pages with file and page citations; vision model, fields out; the upload is the source; nothing is stored). */
export const useAiDocReading = () => useMutation<AiAnswer, ApiError, { filename: string; mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; content_base64: string; instruction?: string }>({
  mutationFn: (body) => api.post('/ai/doc-reading', { body }),
});

/** Contract 0.15.9586: GET /ai/records/{kind}/{id} - the AI record reader: one record of any of the five kinds, read as the caller; masked field codes omitted; a hidden record is a 404. */
/** 0.15.2020 (migration 2020): the AI write side. Off by default; the model only proposes, the asker approves, the existing services run it as that person. */
export const WRITE_SCOPES = ['draft_records', 'comments', 'status_moves', 'documents'] as const;
export type AiWriteScope = (typeof WRITE_SCOPES)[number];
export interface AiWriteScopeConfig { enabled: boolean; approval_required: boolean; phase?: 'off' | 'pilot' | 'general'; pilot_users?: string[]; providers?: string[]; models?: string[] }
export interface AiWriteConfig { enabled: boolean; scopes: Record<AiWriteScope, AiWriteScopeConfig>; per_user_daily_writes: number; global_daily_writes: number; second_approver?: boolean; emergency_stop?: boolean; proposal_ttl_hours?: number; maker_checker_scopes?: AiWriteScope[]; require_reason?: boolean; qc?: { enabled: boolean; evidence_required?: boolean; quarantine_on_blocker?: boolean; anomaly_z?: number; max_age_hours?: number | null; required_fields?: string[]; duplicate_keys?: string[] }; ops?: { enabled: boolean; mode?: 'simulate_only'; max_records?: number; history_days?: number }; plc_external?: AiPlcExternalConfig; anomaly?: { enabled: boolean; refusals_per_hour: number; user_share_pct: number; off_hours: string; off_hours_max: number; provider_error_burst: number } }
export interface AiWriteState {
  can_write: boolean; scopes: Record<string, boolean>; can_edit: boolean; second_approver?: boolean; proposal_ttl_hours?: number; maker_checker_scopes?: AiWriteScope[]; require_reason?: boolean;
  write?: AiWriteConfig; qc?: AiWriteConfig['qc']; ops?: AiWriteConfig['ops']; plc_external?: AiPlcExternalConfig; access?: 'off' | 'read' | 'read_write'; version?: number; has_key?: Record<string, boolean>; usage?: { today: number; mine_today: number };
}
export interface AiWriteRequest {
  id: string; scope: AiWriteScope; kind: string; status: 'proposed' | 'running' | 'applied' | 'failed' | 'rejected' | 'expired'; approval_required: boolean;
  target?: Record<string, unknown>; payload?: Record<string, unknown>; dry_run?: Record<string, unknown>; error_code?: string | null; created_at?: string; mine?: boolean; second_approved?: boolean;
}
export const useAiWriteState = () => useQuery({ queryKey: ['ai-write'], queryFn: () => api.get<AiWriteState>('/ai/write') });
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
  return useMutation<AiWriteRequest, ApiError, { id: string; reason?: string }>({
    mutationFn: ({ id, reason }) => api.post(`/ai/write/requests/${id}/${action}`, { body: reason ? { reason } : {} }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write-requests'] }); },
  });
};

export const useConfirmAiWrite = () => {
  const qc = useQueryClient();
  return useMutation<AiWriteState, ApiError, { version: number; reason: string }>({
    mutationFn: ({ version, reason }) => api.post('/settings/ai/write/confirm', { version, body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-write'] }); },
  });
};
export const useAiGovernanceReview = () => useMutation<unknown, ApiError, { checked: string[]; findings: string; reason: string }>({
  mutationFn: (body) => api.post('/settings/ai/write/review', { body }),
});
export interface AiOpsPlan { status: string; executed: boolean; steps: { step: number; kind: string; detail: string }[]; conflicts?: string[]; simulation: { records_affected: number; note: string }; loops: string[]; impact: { risk: string; approval_required: boolean }; activation: string }
interface AiPlcConnector { key: string; name: string; owner: string; environment: string; tenant_id: string; enabled: boolean; sources: Record<string, boolean>; read_scope: string[]; destination_allowlist: string[]; classification: string; retention_hours: number }
interface AiPlcExternalConfig { enabled: boolean; connectors?: AiPlcConnector[]; allowances?: Record<string, boolean>; kill_switches?: Record<string, boolean>; rate_limit_per_hour?: number; timeout_seconds?: number; cost_cap_per_day?: number }
export interface AiPlcExternalAssess { ok: boolean; executed: boolean; read_only: boolean; external_write: boolean; source_enabled: boolean; kill_switch_active: boolean; problems: string[]; egress: { ok: boolean; send: { name: string; value: string }[]; dropped: string[]; problems: string[] } | null; facts: { state: string; values: unknown[]; usable_count: number }; manual_fallback: boolean }
export const useAiPlcExternalAssess = () => useMutation<AiPlcExternalAssess, ApiError, { connector_key: string; source: string; destination: string; fields: { name: string; value: string; class: string; needed: boolean }[]; facts: unknown[] }>({
  mutationFn: (body) => api.post('/ai/write/plc-external/assess', { body }),
});
export const useAiOpsPlan = () => useMutation<AiOpsPlan, ApiError, { instruction: string }>({
  mutationFn: (body) => api.post('/ai/write/ops-plan', { body }),
});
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
/** AI-02/ASK/QAL-03: the structured context envelope; the server validates it and re-reads the selection as the caller. */
export interface AiAskContext {
  /** PMO39: scope the question to one project the caller is a member of; the server enforces it and only that project's records are read or cited. */
  project_id?: string;
  surface: 'record' | 'register' | 'task' | 'document' | 'company' | 'warehouse' | 'dashboard' | 'report' | 'connect' | 'mobile' | 'global';
  selection: { kind: AiRecordKind; id: string }[];
  filters: Record<string, string | number | boolean>;
  period?: { from: string; to: string };
  language?: 'ar' | 'en';
}
/** INT-02: the one unified result bundle every surface renders without re-computing anything. */
interface AiAskBundle {
  version: 1;
  request_id: string | null;
  execution_status: 'answered' | 'needs_clarification' | 'no_evidence';
  answer: string;
  table: { columns: string[]; rows: { kind: string; display: string; field: string; value: string | number | boolean | null; citation_id: string }[]; truncated: boolean };
  chart: { type: 'bar'; title_en: string; title_ar: string; series: { label: string; value: number; citation_ids: string[] }[] };
  citations: (AiSource & { citation_id: string; open: { api: string; web: string | null }; as_of: string })[];
  plan: { intent: string; entities: string[]; filters: Record<string, unknown>; period: { from: string; to: string } | null; grain: 'record'; limit: number; records_read: number; semantic: boolean; as_of: string };
  qc_warnings: { code: string; detail_en: string; detail_ar: string }[];
  clarification: null | { code: string; question_en: string; question_ar: string; options: { id: string; label_en: string; label_ar: string; effect_en: string; effect_ar: string }[] };
  proposed_actions: { kind: 'task' | 'report' | 'decision'; status: 'proposed'; endpoint: string; requires_session: true }[];
  state: Record<string, unknown>;
}
export interface AiAskAnswer extends Omit<AiAnswer, 'id'> { id: string | null; bundle: AiAskBundle }
export const useAiAsk = () => useMutation<AiAskAnswer, ApiError, { question: string; records?: { kind: AiRecordKind; id: string }[]; session_id?: string; semantic?: boolean; context?: AiAskContext; clarification_answer?: string }>({
  mutationFn: (body) => api.post('/ai/ask', { body }),
});

/** Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic - the per-source doors and chunking knobs of the semantic index (reason + If-Match, like the AI configuration). */
export const useSetAiSemantic = () => {
  const qc = useQueryClient();
  return useMutation<AiSemanticState, ApiError, { version: number; settings: AiSemanticSettings; reason: string }>({
    mutationFn: ({ version, settings, reason }) => api.put('/settings/ai/semantic', { version, body: { ...settings, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};

/** Contract 0.15.12234 (migration 12234, ISDP-09): AI visual inspection - drafts for human review, never auto-accepted. */
export const useSetAiVisual = () => {
  const qc = useQueryClient();
  return useMutation<AiVisualState, ApiError, { version: number; settings: AiVisualSettings; reason: string }>({
    mutationFn: ({ version, settings, reason }) => api.put('/settings/ai/visual', { version, body: { ...settings, reason } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-config'] }); },
  });
};
export interface AiVisualImage { filename: string; mime: 'image/jpeg' | 'image/png' | 'image/webp'; content_base64: string }
export const useAiVisualCreate = () => {
  const qc = useQueryClient();
  return useMutation<AiVisualInspection, ApiError, { site_id?: string; task_id?: string; slot_id?: string; document_file_id?: string; quality_ref?: string; kcp_code?: string; region_id?: number; checklist: { code: string; label: string; expected?: string }[]; instruction?: string; images: AiVisualImage[] }>({
    mutationFn: (body) => api.post('/ai/visual-inspection', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-visual'] }); },
  });
};
export const useAiVisualList = (enabled: boolean) => useQuery({
  queryKey: ['ai-visual'], enabled, queryFn: () => api.get<{ items: AiVisualInspection[] }>('/ai/visual-inspection'),
});
export const useAiVisualStats = (enabled: boolean) => useQuery({
  queryKey: ['ai-visual-stats'], enabled, queryFn: () => api.get<AiVisualStats>('/ai/visual-inspection/stats'),
});
export const useAiVisualDecide = () => {
  const qc = useQueryClient();
  return useMutation<AiVisualInspection, ApiError, { id: string; decision: 'approved' | 'rejected'; reason?: string }>({
    mutationFn: ({ id, decision, reason }) => api.post(`/ai/visual-inspection/${id}/decision`, { body: { decision, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-visual'] }); void qc.invalidateQueries({ queryKey: ['ai-visual-stats'] }); },
  });
};

/** Contract 0.15.9734 (migration 9734): ask memory - short multi-turn sessions for the free-form ask. A session belongs to
 *  its owner alone, lives 24 hours from its last turn (the daily sweep and any data reset wipe it) and needs the
 *  ask_memory feature switch (default off) next to ask. */
export interface AiAskSessionSummary { id: string; title: string; created_at: string; updated_at: string; expires_at: string; state?: Record<string, unknown> }
export const useAiAskSessions = (enabled: boolean) => useQuery({
  queryKey: ['ai-ask-sessions'], enabled, queryFn: () => api.get<AiAskSessionSummary[]>('/ai/ask/sessions'),
});
export const useAiAskCreateSession = () => {
  const qc = useQueryClient();
  return useMutation<AiAskSessionSummary, ApiError, { context?: AiAskContext } | void>({
    mutationFn: (body) => api.post('/ai/ask/sessions', { body: body ?? {} }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
export const useAiAskRenameSession = () => {
  const qc = useQueryClient();
  return useMutation<AiAskSessionSummary, ApiError, { id: string; title: string }>({
    mutationFn: ({ id, title }) => api.patch(`/ai/ask/sessions/${id}`, { body: { title } }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
/** ASK-05: convert an answer to a proposed task / report / decision (proposal only; execution stays with its own door). */
export const useAiAskConvert = () => useMutation<{ proposal: { id: string; kind: string; title: string; status: string }; execution_status: 'proposed' }, ApiError, { session_id: string; kind: 'task' | 'report' | 'decision'; title: string; note?: string }>({
  mutationFn: (body) => api.post('/ai/ask/convert', { body }),
});
export const useAiAskDeleteSession = () => {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, ApiError, string>({
    mutationFn: (id) => api.del(`/ai/ask/sessions/${id}`), onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-ask-sessions'] }); },
  });
};
/** AI-11.01 training on simulation data only: approved catalogue (no correct
 * options leave the server) and server-side quiz grading for the caller. */
export interface AiTrainingModule {
  module_id: string; title_ar: string; title_en: string; content_version: number;
  data_source: 'simulation'; simulation_badge_ar?: string; simulation_badge_en?: string;
  pass_score_percent: number;
  quiz: { question_id: string; prompt_ar: string; prompt_en: string; options: { id: string; labelAr: string; labelEn: string }[] }[];
}
export interface AiTrainingGrade {
  module_id: string; content_version: number; answered: number; correct: number;
  score_percent: number; passed: boolean; completed_module_ids: string[];
}
export const useAiTrainingModules = (enabled: boolean) => useQuery({
  queryKey: ['ai-training-modules'], enabled,
  queryFn: () => api.get<{ items: AiTrainingModule[] }>('/ai/training/modules'),
});
export const useAiTrainingGrade = () => useMutation<AiTrainingGrade, ApiError, { module_id: string; answers: Record<string, string> }>({
  mutationFn: (body) => api.post('/ai/training/grade', { body }),
});

/** GET /ai/ask/availability: the independent Ask module is present in this installation. While it is
 * absent the one Ask entry is not shown at all, so a shown entry never fails with the delegation
 * 503. Questions themselves go through the one Ask panel and POST /ask (context/history/threads);
 * POST /ai/ask is the memory carrier door (9734). */
export const useAiAskAvailability = () => useQuery({
  queryKey: ['ai-ask-availability'], staleTime: 30_000,
  queryFn: () => api.get<{ available: boolean }>('/ai/ask/availability'),
});

/** AI platform settings (ai.reader.platform, off by default): hierarchy, kill switch, classification,
 * citations, evaluation drift/incidents, orchestrator/tool registry/semantic layer, SEC controls. */
export interface AiPlatformState { max_records: number; platform: Record<string, unknown>; version: number; can_edit: boolean; status?: Record<string, unknown> }
export const useAiPlatform = (enabled = true) => useQuery({ queryKey: ['ai-platform'], enabled, queryFn: () => api.get<AiPlatformState>('/settings/ai/platform') });
export const useSetAiPlatform = () => {
  const qc = useQueryClient();
  return useMutation<AiPlatformState, ApiError, { platform: Record<string, unknown>; reason: string; version?: number }>({
    mutationFn: (body) => api.put('/settings/ai/platform', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['ai-platform'] }); },
  });
};
export const useAiPlatformSimulate = () => useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
  mutationFn: (body) => api.post('/settings/ai/platform/simulate', { body }),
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
