import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Report Center (contract 0.15.10810): the ready report library and a run of one report. Reads only. */
type ReportGroup = { key: string; label_en: string; label_ar: string };
interface ReportLibraryItem {
  key: string; group: string; title_en: string; title_ar: string;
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
export interface AdvancedSettings {
  calculated_enabled: boolean; max_calculated_fields: number; compare_enabled: boolean; compare_max_rows: number;
  packs_enabled: boolean; max_packs_per_owner: number; max_pack_sections: number; layout_consistency_enabled: boolean;
  performance_enabled: boolean; performance_retention_days: number; slow_run_ms: number; unused_days: number;
  cache_enabled: boolean; cache_ttl_seconds: number; cache_max_rows: number; query_budget_ms: number;
  quality_enabled: boolean; quality_null_ratio_pct: number; quality_anomaly_pct: number; quality_stale_minutes: number;
  consistency_block_publish: boolean;
  version: number; can_edit: boolean;
}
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
export interface PackSection {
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
export interface PerformanceRow { report_key: string; runs: number; failures: number; truncated_runs: number; cache_hits?: number; budget_exceeded_runs?: number; users: number; avg_ms: number; p95_ms: number; max_ms: number; avg_rows: number; last_run_at: string | null; flags: string[] }
export const useReportPerformance = (days = 30) => useQuery({
  queryKey: ['report-performance', days], retry: false,
  queryFn: () => api.get<{ days: number; items: PerformanceRow[] }>('/reports/performance', { query: { days } }),
});

/** Customized Reports + Ask presence (11720): plan, citations, QC, narrative from one run. */
export interface ReportCitation {
  id: string; value: number; unit: string; metric: string; label_en: string; label_ar: string;
  source: string; as_of: string; record_count: number; formula: string | null;
  definition_version: number | null; query_id: string;
  drill: { report_key: string; group_key: string | null; column: string };
}
export interface ReportCustomPreview {
  plan: { query_id: string; plan_hash: string; intent: string; executed: boolean; group_by: string | null; limit: number };
  run: ReportRun; narrative: string; citations: ReportCitation[];
  qc: { ok: boolean; issues: { code: string; severity: string; detail: string }[] };
  mobile: { columns: ReportColumn[]; rows: Record<string, unknown>[]; pinned_first_column: string | null; total_rows: number; truncated: boolean };
  export_appendix: string | null;
}
export interface AskPresence {
  visible: boolean; reason: string; placement: string; non_blocking: boolean;
  label_en: string; label_ar: string; surface: string; permissions: string[];
}
export const useAskPresence = (surface = 'report_center') =>
  useQuery({ queryKey: ['ask-presence', surface], queryFn: () => api.get<AskPresence>('/reports/ask-presence', { query: { surface } }) });
export const useCustomPreview = () => useMutation<ReportCustomPreview, ApiError, { definition: Record<string, unknown>; lang?: 'ar' | 'en' }>({
  mutationFn: (input) => api.post<ReportCustomPreview>('/reports/custom/preview', { body: input }),
});
