import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { AskMessage, AskQuestionResult, AskShareResult, AskThreadSummary, ConnectAsk, ConnectAskState } from './types';
import type { components } from './schema';

/** 8080 (design docs/spec/connect-ask.md): the Ask assistant surface. The top-bar button and panel, the conversation
 * list, the question composer, the per-conversation delete and the share-to-thread action. Everything reads the guarded
 * switch first; while `enabled` is false no Ask entry shows. */

/** The Ask switch, the caps and the module scope (8080); while off the top bar shows no Ask button. */
export const useConnectAskFeatures = (enabled = true) => useQuery({ queryKey: ['connect-ask-features'], enabled, queryFn: () => api.get<ConnectAsk>('/connect/ask/features'), staleTime: 30_000 });

/** Settings > Connect > Ask (8080). */
export const useConnectAskSettings = (enabled = true) => useQuery({ queryKey: ['connect-ask-settings'], enabled, queryFn: () => api.get<ConnectAskState>('/settings/connect-ask'), staleTime: 30_000 });

export function useSetConnectAskSettings() {
  const qc = useQueryClient();
  return useMutation<ConnectAskState, ApiError, { version: number; reason: string; value: ConnectAsk }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/connect-ask', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['connect-ask-settings'] }); void qc.invalidateQueries({ queryKey: ['connect-ask-features'] }); },
  });
}

/** My Ask conversations (8080). */
export const useAskThreads = (enabled = true) => useQuery({ queryKey: ['ask-threads'], enabled, queryFn: () => api.get<AskThreadSummary[]>('/connect/ask/threads'), staleTime: 15_000 });

/** The messages of the open conversation (8080); polled gently while the panel waits on the engine. */
export const useAskMessages = (threadId: string | null) =>
  useQuery({
    queryKey: ['ask-messages', threadId],
    enabled: threadId !== null,
    queryFn: () => api.get<AskMessage[]>(`/connect/ask/threads/${threadId}/messages`),
    refetchInterval: (q) => {
      const rows = q.state.data ?? [];
      return rows.length > 0 && rows[rows.length - 1]!.role === 'question' ? 3000 : false;
    },
  });

/** Queue a question; a missing thread_id opens a new conversation (8080). */
export function useAskQuestion() {
  const qc = useQueryClient();
  return useMutation<AskQuestionResult, ApiError, { thread_id?: string | null; question: string }>({
    mutationFn: (b) => api.post('/connect/ask/questions', { body: b }),
    onSettled: (_d, _e, v) => {
      void qc.invalidateQueries({ queryKey: ['ask-threads'] });
      void qc.invalidateQueries({ queryKey: ['ask-messages', v.thread_id ?? null] });
    },
  });
}

/** Delete one of my conversations (8080). */
export function useDropAskThread() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { id: string }>({
    mutationFn: ({ id }) => api.del(`/connect/ask/threads/${id}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['ask-threads'] }),
  });
}

/** Share an answer into a Connect thread, citations attached as links (8080). */
export function useShareAskAnswer(threadId: string) {
  return useMutation<AskShareResult, ApiError, { message_id: string; target_thread_id: string }>({
    mutationFn: (b) => api.post(`/connect/ask/threads/${threadId}/share`, { body: b }),
  });
}

/** N-140 "Ask" stage A (migration 3210, contract 0.15.3210): the deterministic query assistant, off by default behind `ask.features`. */
type S = components['schemas'];
type AskFeatures = S['AskFeatures'];
type AskFeaturesState = S['AskFeaturesState'];
type AskSaveInput = S['AskSaveInput'];
type AskAnswer = S['AskAnswer'];
export interface AskExtensions {
  multi_step: { enabled: boolean; max_steps: number; pause_after_steps: number; require_confirm_before_write: boolean };
  compare: { enabled: boolean; max_items: number; allow_export: boolean; delta_threshold_pct: number };
  report_from_chat: { enabled: boolean; formats: ('markdown' | 'text')[] };
  convert: { enabled: boolean; targets: ('task' | 'issue' | 'decision')[]; duplicate_check: boolean; default_due_days: number };
  glossary: { enabled: boolean; version: number; custom_terms: { term: string; ar: string; en: string; synonyms?: string[] }[] };
  save_share: { enabled: boolean; allow_share: boolean; allow_external_share: boolean; retention_days: number; share_expiry_days: number; max_shares_per_chat: number };
  research: { enabled: boolean; max_subquestions: number; require_sources: boolean; allow_external: boolean; max_sources: number };
  writing: { enabled: boolean; modes: ('draft' | 'rewrite' | 'summarize' | 'translate')[]; max_chars: number };
  voice: { enabled: boolean; input: boolean; output: boolean };
}

/** Ask presence (9939 + 9940): where the ONE Ask entry is clearly visible; every surface on by
 * default once Ask is on. `visibility` governs that same single entry, panel and shortcut
 * (show/position/size/shortcut/excluded_surfaces) inside ask.features — there is no second
 * visibility set in ai.config. Wide: fixed header entry + contextual panel, never a floating
 * button over tables/forms/maps. Mobile/Connect/field: restricted navigation entry + bottom panel. */
export type AskSurface =
  | 'tables' | 'forms' | 'maps' | 'connect' | 'field' | 'reports' | 'settings' | 'records' | 'centres';
export interface AskVisibility {
  show: boolean;
  position: 'header_start' | 'header_end';
  size: 'sm' | 'md' | 'lg';
  shortcut: 'ctrl+shift+k' | 'ctrl+.' | 'ctrl+/' | 'alt+a' | 'none';
  excluded_surfaces: AskSurface[];
}
const ASK_VISIBILITY_DEFAULTS: AskVisibility = {
  show: true, position: 'header_end', size: 'md', shortcut: 'ctrl+shift+k', excluded_surfaces: [],
};
const ASK_SURFACES: AskSurface[] = [
  'tables', 'forms', 'maps', 'connect', 'field', 'reports', 'settings', 'records', 'centres',
];
function normalizeAskVisibility(raw: Partial<AskVisibility> | undefined): AskVisibility {
  const g = raw ?? {};
  return {
    show: typeof g.show === 'boolean' ? g.show : ASK_VISIBILITY_DEFAULTS.show,
    position: g.position === 'header_start' || g.position === 'header_end' ? g.position : ASK_VISIBILITY_DEFAULTS.position,
    size: g.size === 'sm' || g.size === 'md' || g.size === 'lg' ? g.size : ASK_VISIBILITY_DEFAULTS.size,
    shortcut: g.shortcut === 'ctrl+shift+k' || g.shortcut === 'ctrl+.' || g.shortcut === 'ctrl+/'
      || g.shortcut === 'alt+a' || g.shortcut === 'none' ? g.shortcut : ASK_VISIBILITY_DEFAULTS.shortcut,
    excluded_surfaces: Array.isArray(g.excluded_surfaces)
      ? [...new Set(g.excluded_surfaces.filter((x): x is AskSurface => ASK_SURFACES.includes(x)))]
      : [],
  };
}
export interface AskExperience {
  header: boolean; command_palette: boolean; contextual: boolean; connect: boolean;
  reports: boolean; records: boolean; tables: boolean; centres: boolean;
  mobile_entry: boolean; quick_actions: boolean; feedback: boolean;
  visibility: AskVisibility;
}
const ASK_EXPERIENCE_DEFAULTS: AskExperience = {
  header: true, command_palette: true, contextual: true, connect: true,
  reports: true, records: true, tables: true, centres: true,
  mobile_entry: true, quick_actions: true, feedback: true,
  visibility: { ...ASK_VISIBILITY_DEFAULTS, excluded_surfaces: [] },
};
export function normalizeAskExperience(raw: Partial<AskExperience> | undefined): AskExperience {
  return {
    ...ASK_EXPERIENCE_DEFAULTS, ...(raw ?? {}),
    visibility: normalizeAskVisibility(raw?.visibility),
  };
}

/** Project-initiation assistant settings (ask.features.initiation, 12114):
 *  off by default, no topic offered until enabled. Draft proposals only;
 *  approval alone lets the record owner make the official entry. */
export const INITIATION_TOPICS = [
  'business_case', 'document', 'plan', 'task', 'milestone', 'workflow',
  'wbs', 'sequence', 'risk', 'resource', 'quality', 'communications',
  'finance', 'contracts', 'stakeholder', 'steering_committee',
] as const;
export type InitiationTopic = (typeof INITIATION_TOPICS)[number];
export interface InitiationAskSettings {
  enabled: boolean; topics_enabled: InitiationTopic[];
  require_evidence: boolean; require_diff_preview: boolean;
  separate_copied_inferred: boolean; review_required: boolean;
  approver_roles: string[]; reviewer_roles: string[];
  idempotency_required: boolean; undo_before_approval: boolean;
  audit_enabled: boolean; max_proposals: number;
}
export const INITIATION_ASK_DEFAULTS: InitiationAskSettings = {
  enabled: false, topics_enabled: [], require_evidence: true,
  require_diff_preview: true, separate_copied_inferred: true,
  review_required: true, approver_roles: ['pmo'], reviewer_roles: ['pmo'],
  idempotency_required: true, undo_before_approval: true, audit_enabled: true,
  max_proposals: 50,
};
export function normalizeInitiationAsk(raw: Partial<InitiationAskSettings> | undefined): InitiationAskSettings {
  const g = raw ?? {};
  const roles = (v: string[] | undefined, d: string[]) =>
    Array.isArray(v) && v.length ? v.filter((x) => typeof x === 'string') : d;
  return {
    enabled: g.enabled === true,
    topics_enabled: Array.isArray(g.topics_enabled)
      ? g.topics_enabled.filter((t): t is InitiationTopic => INITIATION_TOPICS.includes(t)) : [],
    require_evidence: g.require_evidence !== false,
    require_diff_preview: g.require_diff_preview !== false,
    separate_copied_inferred: g.separate_copied_inferred !== false,
    review_required: g.review_required !== false,
    approver_roles: roles(g.approver_roles, INITIATION_ASK_DEFAULTS.approver_roles),
    reviewer_roles: roles(g.reviewer_roles, INITIATION_ASK_DEFAULTS.reviewer_roles),
    idempotency_required: g.idempotency_required !== false,
    undo_before_approval: g.undo_before_approval !== false,
    audit_enabled: g.audit_enabled !== false,
    max_proposals: typeof g.max_proposals === 'number'
      ? Math.min(500, Math.max(1, Math.trunc(g.max_proposals))) : INITIATION_ASK_DEFAULTS.max_proposals,
  };
}
export interface InitiationProposalResult {
  ok: boolean; duplicate: boolean; next_status: string; mode: 'draft_only';
  official: boolean;
  official_entry: { via: 'record_owner'; owner_module: string; proposal_id: string } | null;
  problems: string[];
  preview: { diff: unknown[]; copied_claims: unknown[]; inferred_claims: unknown[];
    sources: unknown[]; evidence: unknown[] };
}
export function useInitiationProposal() {
  return useMutation<InitiationProposalResult, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/ask/initiation-proposal', { body }),
  });
}

/** The visible context envelope (QAL-03): grants nothing; the server re-checks scope. */
export interface AskContext {
  /** Seed question for the panel (voice command, palette): shown/sent in Ask, never part of the server context envelope. */
  question?: string;
  surface?: string;
  screen?: string;
  entity?: { kind: string; id: string; label?: string };
  selection?: { kind: string; id: string; label?: string }[];
  filters?: Record<string, string | number | boolean | null>;
  period?: string;
  locale?: string;
}
export interface AskTurn { role: 'question' | 'answer'; text: string }
interface AskState {
  engine: string; term?: string | null; screen?: string; period?: string | null;
  filters?: Record<string, string | number | boolean | null>;
  selection_count: number; surface?: string | null;
}
export interface AskQuickAction {
  key: string; label_en: string; label_ar: string;
  kind: 'follow_up' | 'extension' | 'navigate';
  question?: string; action?: string; href?: string;
}
/** The one result bundle (9939) every surface renders. */
interface AskBundle {
  narrative?: string | null;
  table?: { columns: string[]; rows: (string | number | null)[][] } | null;
  chart?: { kind: 'bar'; series: { label: string; value: number }[] } | null;
  query_plan?: {
    engine: string; understood: string;
    filters: Record<string, string | number | boolean | null>;
    selection_count: number; surface: string | null; screen: string | null;
    period: string | null; requires_confirmation: boolean; steps: string[];
  };
  preview?: { kind: string; requires_confirmation: boolean; generated?: unknown };
  quick_actions?: AskQuickAction[];
  followups?: AskQuickAction[];
  context?: AskContext | null;
  state?: AskState;
  clarification?: {
    needed: boolean; reason?: string;
    options: { key: string; label_en: string; label_ar: string; question: string }[];
  };
}
export type AskAnswerBundle = AskAnswer & AskBundle;
const ASK_EXTENSIONS_DEFAULTS: AskExtensions = {
  multi_step: { enabled: false, max_steps: 5, pause_after_steps: 0, require_confirm_before_write: true },
  compare: { enabled: false, max_items: 4, allow_export: true, delta_threshold_pct: 0 },
  report_from_chat: { enabled: false, formats: ['markdown'] },
  convert: { enabled: false, targets: ['task', 'issue', 'decision'], duplicate_check: true, default_due_days: 7 },
  glossary: { enabled: false, version: 1, custom_terms: [] },
  save_share: { enabled: false, allow_share: false, allow_external_share: false, retention_days: 90, share_expiry_days: 30, max_shares_per_chat: 20 },
  research: { enabled: false, max_subquestions: 5, require_sources: true, allow_external: false, max_sources: 20 },
  writing: { enabled: false, modes: ['draft', 'rewrite', 'summarize', 'translate'], max_chars: 20000 },
  voice: { enabled: false, input: true, output: true },
};
/** Merge stored extensions over defaults per extension, so older stored shapes gain new fields. */
export function normalizeAskExtensions(raw: Partial<AskExtensions> | undefined): AskExtensions {
  const out = { ...ASK_EXTENSIONS_DEFAULTS };
  (Object.keys(ASK_EXTENSIONS_DEFAULTS) as (keyof AskExtensions)[]).forEach((k) => {
    out[k] = { ...ASK_EXTENSIONS_DEFAULTS[k], ...(raw?.[k] ?? {}) } as never;
  });
  return out;
}
type AskGenerated = S['AskGenerated'];

/** The public flags, for every signed-in user (`GET /ask/features`). Fails closed: an error reads as off. */
export const useAskFeatures = () =>
  useQuery({
    queryKey: ['askFeatures'],
    staleTime: 60_000,
    queryFn: () => api.get<AskFeatures>('/ask/features'),
  });

/** The full state with the version, for Settings > Ask (`GET /settings/ask-features`). */
export const useAskSettings = () =>
  useQuery({
    queryKey: ['askSettings'],
    queryFn: () => api.get<AskFeaturesState>('/settings/ask-features'),
  });

export function useSetAskSettings() {
  const qc = useQueryClient();
  return useMutation<AskFeaturesState, ApiError, { version: number; body: AskSaveInput }>({
    mutationFn: ({ version, body }) => api.put('/settings/ask-features', { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['askSettings'] });
      void qc.invalidateQueries({ queryKey: ['askFeatures'] });
    },
  });
}

/** Ask a question (`POST /ask`). */
export function useAsk() {
  return useMutation<AskAnswerBundle, ApiError, { question: string; confirmed?: AskGenerated; records?: { kind: string; id: string }[]; context?: AskContext; history?: AskTurn[]; state?: AskState }>({
    mutationFn: (body) => api.post('/ask', { body }),
  });
}

/** One Ask extension action (`POST /ask/extensions`); each extension is off by default server-side. */
export function useAskExtension() {
  return useMutation<Record<string, unknown>, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/ask/extensions', { body }),
  });
}

/** A shared saved chat by token (`GET /ask/shared/:token`); external share is off by default server-side. */
export const useAskShared = (token: string | undefined) =>
  useQuery({
    queryKey: ['askShared', token],
    enabled: !!token,
    queryFn: () => api.get<Record<string, unknown>>(`/ask/shared/${encodeURIComponent(token ?? '')}`),
  });

/** PMI/PRINCE2 report Ask context (topic 9): sourced, proposal-only. */
interface PmiReportAskContext {
  mode: 'proposal_only'; official: false;
  template_key: string; project_ref: string; period: string; dedupe_key: string;
  decision_ref: string | null; tolerance_ref: string | null; stage_ref: string | null;
  claims: { text: string; sourceRef: string }[];
  lineage: { report_key: string; as_of: string; definition_version: number }[];
  surface: 'wide' | 'mobile' | 'connect' | 'field';
  suggested_questions: string[];
}
export function usePmiReportAskContext() {
  return useMutation<PmiReportAskContext, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post('/ask/pmi-report-context', { body }),
  });
}
