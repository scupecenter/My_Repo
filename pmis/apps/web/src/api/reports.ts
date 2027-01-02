import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Report Center (contract 0.15.10810): the ready report library and a run of one report. Reads only. */
type ReportGroup = { key: string; label_en: string; label_ar: string };
interface ReportLibraryItem {
  key: string; group: string; title_en: string; title_ar: string;
  definition_kind?: string; source_kind?: string; definition_version?: number;
  group_by: 'state' | 'region' | 'record_type' | 'site_code';
  default_view: 'table' | 'grouped' | 'chart' | 'cards';
}
export interface ReportLibrary { groups: ReportGroup[]; items: ReportLibraryItem[] }
export interface ReportJoin { source: string; left: string; right: string; type?: 'inner' | 'left' }
export type CalcOp = 'add' | 'sub' | 'mul' | 'div' | 'pct' | 'avg' | 'min' | 'max' | 'coalesce';
type CalcOperand = { kind: 'column'; code: string } | { kind: 'const'; value: number } | { kind: 'expr'; op: CalcOp; left: CalcOperand; right: CalcOperand };
export interface CalculatedField { code: string; label_en: string; label_ar: string; op: CalcOp; left: CalcOperand; right: CalcOperand; decimals?: number }
export interface ReportLayout {
  view?: 'table' | 'cards' | 'grouped' | 'chart';
  columns?: { code: string; visible: boolean; width?: number }[];
  orientation?: 'portrait' | 'landscape'; paper?: 'A4' | 'A3' | 'Letter';
  show_totals?: boolean; show_as_of?: boolean; repeat_header?: boolean;
  direction?: 'rtl' | 'ltr'; numerals?: 'western' | 'arabic';
}
interface LayoutDescriptor { hash: string; view: string; columns: string[]; orientation: string; paper: string; show_totals: boolean; show_as_of: boolean; repeat_header: boolean; calculated: string[]; direction: string; numerals: string }
interface ReportRunInput {
  region_id?: number; from?: string; to?: string; company_id?: string;
  group_by?: 'state' | 'region' | 'record_type' | 'site_code'; join?: ReportJoin;
  calculated_fields?: CalculatedField[]; layout?: ReportLayout;
  definition_version?: number; use_cache?: boolean;
}
interface ReportColumn { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date' }
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live' | 'cached';
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportRunInput['group_by'] };
  columns: ReportColumn[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  layout?: LayoutDescriptor;
  consistency?: { screen: string; print: string; pdf: string; xlsx: string; csv: string; export: string; schedule: string };
  definition_version?: number | null;
  board_pack?: { complete: boolean; missing_required: string[];
    sections: { key: string; report_key: string | null; title_en: string; title_ar: string;
      required: boolean; present: boolean; narrative?: string; error?: string;
      run?: { key: string; as_of: string; totals: { count: number; sums: Record<string, number> }; truncated: boolean } }[] };
  cache?: { hit: boolean; key: string; expires_at: string | null; budget_exceeded: boolean };
  quality?: { score: number; alerts: string[]; row_count: number; baseline_rows: number | null; null_columns: { column: string; null_pct: number }[]; empty: boolean; stale: boolean };
}

export const useReportLibrary = () => useQuery({ queryKey: ['report-library'], queryFn: () => api.get<ReportLibrary>('/reports/ready') });
export const useRunReport = () => useMutation<ReportRun, ApiError, { key: string; params?: ReportRunInput }>({
  mutationFn: ({ key, params }) => api.post<ReportRun>(`/reports/ready/${key}/run`, { body: params ?? {} }),
});

/** Saved report designs (migration 10810): options of one ready report, private or shared read only. */
interface ReportDesignOptions {
  view?: 'table' | 'cards' | 'grouped' | 'chart'; region_id?: number; from?: string; to?: string;
  group_by?: 'state' | 'region' | 'record_type' | 'site_code'; join?: ReportJoin;
  calculated_fields?: CalculatedField[]; layout?: ReportLayout;
}
export interface ReportDesign {
  id: string; report_key: string; name: string; options: ReportDesignOptions; shared: boolean;
  mine: boolean; owner_name: string | null; updated_at: string;
}
interface ReportDesigns { items: ReportDesign[] }
export interface ReportDesignInput { id?: string; report_key: string; name: string; options?: ReportDesignOptions; shared?: boolean }

export const useReportDesigns = (reportKey: string) => useQuery({ queryKey: ['report-designs', reportKey], enabled: !!reportKey, queryFn: () => api.get<ReportDesigns>('/reports/designs', { query: { report_key: reportKey } }) });
export function useSaveReportDesign() {
  const qc = useQueryClient();
  return useMutation<ReportDesign, ApiError, ReportDesignInput>({
    mutationFn: (input) => api.put<ReportDesign>('/reports/designs', { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}
export function useRemoveReportDesign() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/designs/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
}

/** Advanced (11710): settings, comparison, custom packs, performance analytics. */
type AdvancedBoolKey = 'calculated_enabled' | 'compare_enabled' | 'packs_enabled' | 'layout_consistency_enabled'
  | 'performance_enabled' | 'cache_enabled' | 'quality_enabled' | 'consistency_block_publish';
type AdvancedNumKey = 'max_calculated_fields' | 'compare_max_rows' | 'max_packs_per_owner' | 'max_pack_sections'
  | 'performance_retention_days' | 'slow_run_ms' | 'unused_days' | 'cache_ttl_seconds' | 'cache_max_rows'
  | 'query_budget_ms' | 'quality_null_ratio_pct' | 'quality_anomaly_pct' | 'quality_stale_minutes';
export type AdvancedSettings = Record<AdvancedBoolKey, boolean> & Record<AdvancedNumKey, number>
  & { version: number; can_edit: boolean };
export const useAdvancedSettings = () => useQuery({ queryKey: ['report-advanced-settings'], retry: false, queryFn: () => api.get<AdvancedSettings>('/reports/advanced/settings') });
export function useSaveAdvancedSettings() {
  const qc = useQueryClient();
  return useMutation<AdvancedSettings, ApiError, { version: number; reason: string; settings: Omit<AdvancedSettings, 'version' | 'can_edit'> }>({
    mutationFn: ({ version, reason, settings }) => api.put<AdvancedSettings>('/reports/advanced/settings', { version, body: { ...settings, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-advanced-settings'] }),
  });
}
export interface ReportCompare {
  key: string; added: Record<string, unknown>[]; removed: Record<string, unknown>[];
  changed: { key: string; changes: { column: string; before: unknown; after: unknown }[] }[];
  unchanged: number; totals_delta: { count: number; sums: Record<string, number> };
  groups_delta: { key: string; label: string; before: number; after: number; delta: number }[];
  truncated: boolean; diff_truncated: boolean; csv?: string;
  left?: { definition_version: number | null }; right?: { definition_version: number | null };
}
export const useCompareReport = () => useMutation<ReportCompare, ApiError, { key: string; left: ReportRunInput; right: ReportRunInput; key_column?: string; format?: 'json' | 'csv' }>({
  mutationFn: ({ key, ...body }) => api.post<ReportCompare>(`/reports/ready/${key}/compare`, { body }),
});
interface PackSection {
  key: string; title_en: string; title_ar: string; report_key: string | null;
  narrative?: string; required: boolean; params?: ReportRunInput;
}
export interface ReportPack { id: string; name: string; name_ar: string | null; sections: PackSection[]; shared: boolean; mine: boolean; owner_name: string | null }
export const useReportPacks = () => useQuery({ queryKey: ['report-packs'], retry: false, queryFn: () => api.get<{ items: ReportPack[] }>('/reports/packs') });
export function useSaveReportPack() {
  const qc = useQueryClient();
  return useMutation<ReportPack, ApiError, { id?: string; name: string; name_ar?: string; sections: PackSection[]; shared?: boolean }>({
    mutationFn: (body) => api.put<ReportPack>('/reports/packs', { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-packs'] }),
  });
}
export function useRemoveReportPack() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/packs/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-packs'] }),
  });
}
export interface PackRun {
  id: string; name: string; name_ar: string | null; as_of: string; complete: boolean; missing_required: string[];
  inconsistent_sections?: string[];
  sections: { key: string; title_en: string; title_ar: string; report_key: string | null; present: boolean; required: boolean; narrative?: string; run?: ReportRun; error?: string }[];
  schedule_payload: { pack_id: string; sections: { key: string; layout_hash: string | null }[] };
}
export const useRunReportPack = () => useMutation<PackRun, ApiError, string>({
  mutationFn: (id) => api.post<PackRun>(`/reports/packs/${id}/run`, { body: {} }),
});
interface PerformanceRow { report_key: string; runs: number; failures: number; truncated_runs: number; cache_hits?: number; budget_exceeded_runs?: number; users: number; avg_ms: number; p95_ms: number; max_ms: number; avg_rows: number; last_run_at: string | null; flags: string[] }
export const useReportPerformance = (days = 30) => useQuery({
  queryKey: ['report-performance', days], retry: false,
  queryFn: () => api.get<{ days: number; items: PerformanceRow[] }>('/reports/performance', { query: { days } }),
});

/** Customized Reports + Ask presence (11720): plan, citations, QC, narrative from one run. */
interface ReportCitation {
  id: string; value: number; unit: string; metric: string; label_en: string; label_ar: string;
  source: string; as_of: string; record_count: number; formula: string | null;
  definition_version: number | null; query_id: string; timezone?: string;
  drill: { report_key: string; group_key: string | null; column: string };
}
interface ReportCustomPreview {
  plan: { query_id: string; plan_hash: string; intent: string; executed: boolean; group_by: string | null;
    limit: number; timezone?: string; grain?: string; actual_rows?: number | null;
    definition_version?: number | null };
  definition?: Record<string, unknown>;
  draft?: { id: string; version: number; name: string; kind: string; shared: boolean;
    definition: Record<string, unknown> };
  ask?: { enabled: boolean; engine?: string; text?: string; narrative?: string | null; detail?: string };
  published?: boolean;
  chart?: { type: string; series: { label: string; value: number; citation_id?: string }[] };
  run: ReportRun; narrative: string; citations: ReportCitation[];
  qc: { ok: boolean; issues: { code: string; severity: string; detail: string }[] };
  mobile: { columns: ReportColumn[]; rows: Record<string, unknown>[]; pinned_first_column: string | null; total_rows: number; truncated: boolean };
  export_appendix: string | null;
interface AskPresence {
  visible: boolean; reason: string; placement: string; panel: string; entry: string;
  contextual: boolean; size: 'compact' | 'standard' | 'large'; shortcut: string;
  non_blocking: boolean;
  label_en: string; label_ar: string; surface: string; permissions: string[];
export const useAskPresence = (surface = 'report_center', formFactor: 'wide' | 'mobile' | 'connect' | 'field' = 'wide') =>
  useQuery({ queryKey: ['ask-presence', surface, formFactor],
    queryFn: () => api.get<AskPresence>('/reports/ask-presence', { query: { surface, form_factor: formFactor } }) });
/** One Ask round over one draft definition by reference+version: the first
 * round sends the definition, later rounds send draft_id + expected_version
 * and a columns/filters patch; the answer re-previews that same draft. */
export const useAskDraftRound = () => useMutation<ReportCustomPreview, ApiError, {
  question: string; lang?: 'ar' | 'en'; draft_id?: string; expected_version?: number;
  name?: string; definition?: Record<string, unknown>;
  patch?: { columns?: string[]; filters?: { column: string; op: string; value: string | number | string[] }[];
    group_by?: string | null };
  history?: { role: 'question' | 'answer'; text: string }[];
}>({ mutationFn: (input) => api.post<ReportCustomPreview>('/reports/custom/ask-draft', { body: input }) });
interface ReportCustomDrill {
  group_key: string | null; count: number; rows: Record<string, unknown>[];
  sums: Record<string, number>; reconciles: boolean | null;
  citation: ReportCitation | null;
export const useCustomDrill = () => useMutation<ReportCustomDrill, ApiError,
  { definition: Record<string, unknown>; group_key: string | null; column?: string; lang?: 'ar' | 'en' }>({
  mutationFn: (input) => api.post<ReportCustomDrill>('/reports/custom/drill', { body: input }),
});

/** Board pack settings (11619): assembled sections over the catalogue, off by default, System Admin with a reason, If-Match and audit. */
export interface BoardPackSettings {
  enabled: boolean; max_sections: number;
  require_decisions_section: boolean; require_exceptions_section: boolean;
  version: number; can_edit: boolean;
export const useBoardPackSettings = () => useQuery({ queryKey: ['report-board-pack-settings'], retry: false, queryFn: () => api.get<BoardPackSettings>('/reports/board-pack/settings') });
export function useSaveBoardPackSettings() {
export type ReportDesigns = S['ReportDesigns'];
export type ReportDesign = S['ReportDesign'];
export type ReportDesignInput = S['ReportDesignInput'];
export const useReportDesigns = (reportKey: string) => useQuery({ queryKey: ['report-designs', reportKey], enabled: !!reportKey, queryFn: () => api.get<ReportDesigns>('/reports/designs', { query: { report_key: reportKey } }) });
export function useSaveReportDesign() {
  const qc = useQueryClient();
  return useMutation<ReportDesign, ApiError, ReportDesignInput>({
    mutationFn: (input) => api.put<ReportDesign>('/reports/designs', { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-designs'] }),
  });
export function useRemoveReportDesign() {
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/designs/${id}`),
/** 0.15.8404 and 0.15.8405: a notice (text, the report as PDF, or an uploaded file) to saved company contacts, behind a switch that is OFF by default (Settings > Data > Reports). */
export type ReportsCompanyContacts = S['ReportsCompanyContacts'];
export type ReportSendContactsInput = S['ReportSendContactsInput'];
export type ReportSendContactsResult = S['ReportSendContactsResult'];
export type ReportContactOptions = S['ReportContactOptions'];
export type ReportContactPreview = S['ReportContactPreview'];
export type ReportContactsOptionsInput = { enabled: boolean; text_enabled?: boolean; attachments_enabled?: boolean; allowed_types?: string[]; allow_upload?: boolean; allow_executables?: boolean; max_attachment_kb?: number };
export const useReportContactsSetting = () => useQuery({ queryKey: ['reports-company-contacts'], queryFn: () => api.get<ReportsCompanyContacts>('/settings/reports/company-contacts') });
export function useSetReportContacts() {
  const qc = useQueryClient();
  return useMutation<BoardPackSettings, ApiError, { version: number; reason: string; settings: Omit<BoardPackSettings, 'version' | 'can_edit'> }>({
    mutationFn: ({ version, reason, settings }) => api.put<BoardPackSettings>('/reports/board-pack/settings', { version, body: { ...settings, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-board-pack-settings'] }),
  });
}

/** Customized Reports + Ask presence settings (11720): every switch and limit, System Admin with a reason, If-Match and audit.
 *  Citation is always required (the server only accepts true), so it is shown locked, never offered as a choice. */
export interface ReportCustomSettings {
  custom_enabled: boolean; ask_visible: boolean; ask_contextual: boolean;
  ask_position: 'auto' | 'header' | 'navigation'; ask_size: 'compact' | 'standard' | 'large';
  ask_shortcut: string; ask_excluded_surfaces: string[];
  ask_mobile_position: 'bottom' | 'navigation' | 'hidden';
  max_versions: number; max_definitions_per_owner: number; max_rows: number;
  require_maker_checker: boolean; bulk_threshold: number; data_change_enabled: boolean;
  share_enabled: boolean; schedule_enabled: boolean; export_appendix: boolean;
  snapshot_retention_days: number; mobile_mini_rows: number; mobile_mini_columns: number;
  citation_required: true; qc_block_publish: boolean; sensitive_fields: string[];
  drill_enabled: boolean; data_change_expiry_hours: number;
  version: number; can_edit: boolean;
}
export const useReportCustomSettings = () => useQuery({ queryKey: ['report-custom-settings'], retry: false, queryFn: () => api.get<ReportCustomSettings>('/reports/custom/settings') });
export function useSaveReportCustomSettings() {
  const qc = useQueryClient();
  return useMutation<ReportCustomSettings, ApiError, { version: number; reason: string; settings: Omit<ReportCustomSettings, 'version' | 'can_edit'> }>({
    mutationFn: ({ version, reason, settings }) => api.put<ReportCustomSettings>('/reports/custom/settings', { version, body: { ...settings, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['report-custom-settings'] }); void qc.invalidateQueries({ queryKey: ['ask-presence'] }); },
  });
}

/** PMI/PRINCE2 reporting (12111): official templates, exception/checkpoint, sustainability. Off by default. */
interface PmiTemplate {
  key: string; topic: number; title_en: string; title_ar: string;
  requires: string[]; enabled: boolean;
  sections: { key: string; report_key: string | null; title_en: string; title_ar: string; required: boolean }[];
}
type PmiBoolKey = 'enabled' | 'exception_requires_decision' | 'sustainability_requires_factor_ref'
  | 'ask_context_enabled' | 'mobile_enabled' | 'initiation_requires_quorum' | 'acceptance_requires_signoff'
  | 'sustainability_requires_business_case' | 'can_edit';
type PmiNumKey = 'dedupe_window_hours' | 'benefit_deviation_threshold_pct' | 'declaration_min_rate_pct'
  | 'supplier_min_coverage_pct' | 'version';
type PmiReportingSettings = Record<PmiBoolKey, boolean> & Record<PmiNumKey, number> & {
  templates_enabled: string[]; notify_channels: string[];
  checkpoint_cadence: 'weekly' | 'monthly' | 'stage_gate'; templates: PmiTemplate[];
};
export const usePmiReportingSettings = () => useQuery({ queryKey: ['report-pmi-settings'], retry: false, queryFn: () => api.get<PmiReportingSettings>('/reports/pmi/settings') });
export function useSavePmiReportingSettings() {
/** 0.15.614 (R2-12): an expiring read-only link to a saved report, behind a switch that is OFF by default (Settings > Data > Reports). */
export type ReportsPublicShare = S['ReportsPublicShare'];
export type ReportShareResult = S['ReportShareResult'];
export type ReportShareItem = S['ReportShareList']['items'][number];
export const usePublicShareSwitch = () => useQuery({ queryKey: ['reports-public-share'], queryFn: () => api.get<ReportsPublicShare>('/settings/reports/public-share') });
export function useSetPublicShareSwitch() {
  const qc = useQueryClient();
  return useMutation<ReportsPublicShare, ApiError, { version: number; enabled: boolean; days: number; reason: string }>({
    mutationFn: ({ version, enabled, days, reason }) => api.put<ReportsPublicShare>('/settings/reports/public-share', { version, body: { enabled, days, reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['reports-public-share'] }); void qc.invalidateQueries({ queryKey: ['report-shares'] }); },
  });
export const useReportShares = (enabled: boolean) => useQuery({ queryKey: ['report-shares'], enabled, queryFn: () => api.get<S['ReportShareList']>('/reports/shares') });
export function useShareReport() {
  return useMutation<ReportShareResult, ApiError, { key: string; input: ReportRunInput }>({
    mutationFn: ({ key, input }) => api.post<ReportShareResult>(`/reports/${key}/share`, { body: input }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-shares'] }),
export function useRevokeReportShare() {
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api.del<void>(`/reports/shares/${id}`),

export type ReportsSettings = S['ReportsSettings'];
export type ReportsSettingsInput = S['ReportsSettingsInput'];
export const useReportsSettings = () => useQuery({ queryKey: ['reports-settings'], queryFn: () => api.get<ReportsSettings>('/settings/reports') });
export function useSetReportsSettings() {
  const qc = useQueryClient();
  return useMutation<PmiReportingSettings, ApiError, { version: number; reason: string; settings: Omit<PmiReportingSettings, 'version' | 'can_edit' | 'templates'> }>({
    mutationFn: ({ version, reason, settings }) => api.put<PmiReportingSettings>('/reports/pmi/settings', { version, body: { ...settings, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-pmi-settings'] }),
  });
}
type SourcedMetric = { code: string; value: number; unit: string; source_ref: string }
  & Partial<Record<'baseline' | 'target', number>>
  & Partial<Record<'factor_ref' | 'category' | 'lifecycle_stage' | 'impact_direction'
      | 'measurement_method' | 'period' | 'decision', string>>
  & Partial<Record<'deviation_vs_baseline_pct' | 'deviation_vs_target_pct', number | null>>;
interface OfficialReportResult {
  template_key: string; complete: boolean; duplicate: boolean; dedupe_key: string;
  missing_required: string[]; problems: string[];
  sections: { key: string; title_en: string; title_ar: string; required: boolean; present: boolean; narrative?: string }[];
  lineage: { report_key: string; as_of: string; definition_version: number }[];
  metrics?: SourcedMetric[];
  initiation?: { next_gate_ref: string | null; next_gate_due: string | null; gate_readiness_pct: number | null;
    committee_decision_refs: string[]; quorum_required: number | null; quorum_present: number | null;
    quorum_met: boolean | null; benefit_deviation_pct: number | null; benefit_deviation_flagged: boolean;
    next_checkpoint: string | null } | null;
  acceptance?: { criteria_total: number | null; criteria_met: number | null; criteria_pct: number | null;
    signoff_ref: string | null; outstanding_defects: number | null } | null;
  handover?: { receiver: string | null; asset_refs: string[]; follow_on: string | null } | null;
  benefits?: { code: string; planned: number; actual: number; unit: string; source_ref: string;
    deviation_pct: number | null; deviation_flagged: boolean }[];
  sustainability_summary?: { source_ref: string; declaration_rate: number | null;
    declarations_overdue: number; conflicts_undeclared: number; conflicts_escalated: number;
    supplier_coverage: number | null; escalation_required: boolean; auditable: boolean;
    declarations_total: number; declarations_complete: number; supplier_total: number;
    supplier_assessed: number; code_version: string | null;
    by_category: Record<string, number>;
    declarations_due: Record<string, unknown>[];
    conflicts_escalation_due: number; supplier_failed: number;
    supplier_conditional: number; escalation_owner_id: string | null;
    links: Record<string, unknown> } | null;
}
export function useAssemblePmiReport() {
  return useMutation<OfficialReportResult, ApiError, Record<string, unknown>>({
    mutationFn: (body) => api.post<OfficialReportResult>('/reports/pmi/assemble', { body }),
  });
}
