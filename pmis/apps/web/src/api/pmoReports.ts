import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * 0.15.9649: the PMO reports — the metrics dictionary, the portfolio aggregation and the scheduled reports.
 * Local types: the generated api types are regenerated after the contract lands (`npm run gen:api`), so this file does not import them.
 */
export interface PmoMetricInputRef { name: string; source: 'sites' | 'dash_project_status' | 'dictionary' }
export interface PmoMetric {
  key: string; title_en: string; title_ar: string; definition_en: string; definition_ar: string;
  kind: 'direct' | 'weighted' | 'derived'; formula: string; inputs: PmoMetricInputRef[]; source: 'sites' | 'dash_project_status' | 'dictionary';
  drill: 'sites' | 'values' | 'none'; unit: string; active: boolean;
}
export type PmoMetricInput = Omit<PmoMetric, 'key'> & { reason: string };
export interface PmoMetricValue {
  key: string; kind: 'direct' | 'weighted' | 'derived'; value: number | null; numerator: number | null; denominator: number | null;
  coverage_ratio: number | null; formula: string; inputs: PmoMetricInputRef[]; unit: string; as_of: string; drill_count: number;
  /** One value door: live-computable metrics compute live, the rest read their stored value; unavailable is null with a reason. */
  value_source?: 'live_compute' | 'stored'; status?: 'available' | 'unavailable'; unavailable_reason?: string | null; ref_date?: string | null;
}
export interface PmoDictionary { items: PmoMetric[]; stored_items?: PmoMetric[]; source?: 'dictionary_tables' | 'setting'; value_door?: string; version: number; can_edit?: boolean }
export interface PmoDrillRow { site_id?: string; site_code?: string; site_name?: string; site_name_ar?: string | null; region_id?: number; project_phase?: string | null; progress_pct?: number | null; planned_pct?: number | null; measured?: boolean }
export interface PmoDrill { key: string; count: number; rows: PmoDrillRow[] }
export interface PmoPortfolioSite { site_id: string; site_code: string; site_name: string; site_name_ar: string | null; region_id: number; project_phase: string | null; progress_pct: number | null; planned_pct: number | null; measured: boolean }
export interface PmoPortfolio {
  as_of: string; region_id: number | null; site_count: number; measured_count: number; coverage_ratio: number | null;
  progress_pct: number | null; planned_pct: number | null; ahead_pct: number | null; sites: PmoPortfolioSite[];
}
export interface PmoReportSettings { enabled: boolean; odata_enabled: boolean; scheduled_enabled: boolean; unattended: boolean; default_window_days: number; max_rows: number; drill_limit: number; max_schedules_per_owner: number; run_retention_days: number; notify_on_run: boolean; notify_on_failure: boolean; version: number }
export type PmoReportSettingsInput = Omit<PmoReportSettings, 'version'> & { reason: string };
export interface PmoReportSchedule {
  id: string; name: string; cadence: 'daily' | 'weekly' | 'monthly'; weekday?: number; day_of_month?: number;
  spec: { report_key?: 'portfolio'; metrics?: string[]; regions?: number[]; from?: string; to?: string; recipients?: string[] };
  enabled: boolean; unattended: boolean; created_at: string; due: boolean; next_due_at: string; last_run_id: string | null; last_error: string | null;
}
export type PmoReportScheduleInput = Omit<PmoReportSchedule, 'id' | 'created_at' | 'due' | 'next_due_at' | 'last_run_id' | 'last_error'> & { id?: string };
export interface PmoReportRun {
  id: string; schedule_id: string | null; owner_id: string; report_key: string; scope: Record<string, unknown>;
  status: 'running' | 'succeeded' | 'failed'; result: { portfolio: PmoPortfolio; metrics: PmoMetricValue[] } | null;
  error: string | null; idempotency_key: string; started_at: string; finished_at: string | null;
}

export const usePmoMetrics = () =>
  useQuery({ queryKey: ['pmoMetrics'], queryFn: () => api.get<PmoDictionary>('/pmo-reports/metrics') });

export const usePmoMetricValue = (key: string, regionId?: number, asOf?: string) =>
  useQuery({
    queryKey: ['pmoMetricValue', key, regionId ?? null, asOf ?? null],
    queryFn: () => api.get<PmoMetricValue>(`/pmo-reports/metrics/${key}/value`, { query: { ...(regionId !== undefined ? { region_id: regionId } : {}), ...(asOf ? { as_of: asOf } : {}) } }),
    enabled: key.length > 0,
  });

export const usePmoMetricDrill = (key: string, regionId?: number, asOf?: string, limit?: number) =>
  useQuery({
    queryKey: ['pmoMetricDrill', key, regionId ?? null, asOf ?? null, limit ?? null],
    queryFn: () => api.get<PmoDrill>(`/pmo-reports/metrics/${key}/drill`, { query: { ...(regionId !== undefined ? { region_id: regionId } : {}), ...(asOf ? { as_of: asOf } : {}), ...(limit !== undefined ? { limit } : {}) } }),
    enabled: key.length > 0,
  });

export const usePmoPortfolio = (regionId?: number, asOf?: string) =>
  useQuery({
    queryKey: ['pmoPortfolio', regionId ?? null, asOf ?? null],
    queryFn: () => api.get<PmoPortfolio>('/pmo-reports/portfolio', { query: { ...(regionId !== undefined ? { region_id: regionId } : {}), ...(asOf ? { as_of: asOf } : {}) } }),
  });

export const useSavePmoMetric = () => {
  const qc = useQueryClient();
  return useMutation<PmoDictionary, ApiError, { key: string; version: number; body: PmoMetricInput }>({
    mutationFn: ({ key, version, body }) => api.put(`/pmo-reports/metrics/${key}`, { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoMetrics'] }),
  });
};

export const useDeletePmoMetric = () => {
  const qc = useQueryClient();
  return useMutation<PmoDictionary, ApiError, { key: string; version: number; reason: string }>({
    mutationFn: ({ key, version, reason }) => api.del(`/pmo-reports/metrics/${key}`, { version, query: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoMetrics'] }),
  });
};

export const usePmoReportSettings = () =>
  useQuery({ queryKey: ['pmoReportSettings'], queryFn: () => api.get<PmoReportSettings>('/pmo-reports/settings') });

export const useSetPmoReportSettings = () => {
  const qc = useQueryClient();
  return useMutation<PmoReportSettings, ApiError, { version: number; body: PmoReportSettingsInput }>({
    mutationFn: ({ version, body }) => api.put('/pmo-reports/settings', { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoReportSettings'] }),
  });
};

/** Opening the schedules also runs the caller's due schedules in that same request. */
export const usePmoReportSchedules = () =>
  useQuery({ queryKey: ['pmoReportSchedules'], queryFn: () => api.get<{ items: PmoReportSchedule[] }>('/pmo-reports/schedules').then((r) => r.items) });

export const useSavePmoReportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: PmoReportSchedule[] }, ApiError, PmoReportScheduleInput>({
    mutationFn: (body) => api.put('/pmo-reports/schedules', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoReportSchedules'] }),
  });
};

export const useDeletePmoReportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<{ items: PmoReportSchedule[] }, ApiError, string>({
    mutationFn: (id) => api.del(`/pmo-reports/schedules/${id}`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoReportSchedules'] }),
  });
};

export const useRunPmoReportSchedule = () => {
  const qc = useQueryClient();
  return useMutation<PmoReportRun, ApiError, string>({
    mutationFn: (id) => api.post(`/pmo-reports/schedules/${id}/run`),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pmoReportSchedules'] }); void qc.invalidateQueries({ queryKey: ['pmoReportRuns'] }); },
  });
};

export const usePmoReportRuns = () =>
  useQuery({ queryKey: ['pmoReportRuns'], queryFn: () => api.get<{ items: PmoReportRun[] }>('/pmo-reports/runs').then((r) => r.items) });

export const usePmoReportRun = (id: string) =>
  useQuery({ queryKey: ['pmoReportRun', id], queryFn: () => api.get<PmoReportRun>(`/pmo-reports/runs/${id}`), enabled: id.length > 0 });
