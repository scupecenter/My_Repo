import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * 0.15.9649: the PMO reports — the metrics dictionary, the portfolio aggregation and the scheduled reports.
 * Local types: the generated api types are regenerated after the contract lands (`npm run gen:api`), so this file does not import them.
 */
interface PmoMetricInputRef { name: string; source: 'sites' | 'dash_project_status' | 'dictionary' }
export interface PmoMetric {
  key: string; title_en: string; title_ar: string; definition_en: string; definition_ar: string;
  kind: 'direct' | 'weighted' | 'derived'; formula: string; inputs: PmoMetricInputRef[]; source: 'sites' | 'dash_project_status' | 'dictionary';
  drill: 'sites' | 'values' | 'none'; unit: string; active: boolean;
}
type PmoMetricInput = Omit<PmoMetric, 'key'> & { reason: string };
interface PmoDictionary { items: PmoMetric[]; stored_items?: PmoMetric[]; source?: 'dictionary_tables' | 'setting'; value_door?: string; version: number; can_edit?: boolean }
export interface PmoReportSettings { enabled: boolean; odata_enabled: boolean; scheduled_enabled: boolean; unattended: boolean; default_window_days: number; max_rows: number; drill_limit: number; max_schedules_per_owner: number; run_retention_days: number; notify_on_run: boolean; notify_on_failure: boolean; version: number }
type PmoReportSettingsInput = Omit<PmoReportSettings, 'version'> & { reason: string };

export const usePmoMetrics = () =>
  useQuery({ queryKey: ['pmoMetrics'], queryFn: () => api.get<PmoDictionary>('/pmo-reports/metrics') });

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

