import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type DataQualitySettings = S['DataQualitySettings'];
export type DataQualityReport = S['DataQualityReport'];
export type DataQualityInput = Omit<S['DataQualitySettingsInput'], 'reason'> & { reason: string };

export const DQ_CHECKS = ['site_required_empty', 'dates_out_of_order', 'site_without_contractor', 'orphan_ids', 'missing_photos', 'register_required_empty', 'intake_waiting', 'pmo_data_freshness', 'register_duplicate_number', 'register_dates_out_of_order', 'register_dangling_links'] as const;
/** CP-01 (4127): the closed list of register fields an admin may designate as expected (the default carries the R-3 completeness fields). */
export const DQ_REG_FIELDS = ['procurement.supplier_party_id', 'warehouse.invoice_record_id', 'contractors.insurance_expiry', 'incidents.contractor_record_id', 'incidents.authority_notified_date', 'change_control.cost_impact', 'change_control.time_impact_days', 'gecol.billing_account_no', 'invoices.gecol_record_id'] as const;
/** Every check the trend series knows, including the freshness check (C5-8, migration 10521). */
export const DQ_ALL_CHECKS = [...DQ_CHECKS, 'register_stale'] as const;
export type DataQualityTrendsSettings = S['DataQualityTrendsSettings'];
export type DataQualityTrendSeries = S['DataQualityTrendSeries'];
export type DataQualityAlerts = S['DataQualityAlerts'];
export type DataQualityTrendsInput = Omit<S['DataQualityTrendsSettingsInput'], 'reason'> & { reason: string };
export type DataQualityAnomalySettings = S['DataQualityAnomalySettings'];
export type DataQualityAnomaly = S['DataQualityAnomaly'];
export type DataQualityAnomalies = S['DataQualityAnomalies'];
export type DataQualityAnomalyInput = Omit<S['DataQualityAnomalySettingsInput'], 'reason'> & { reason: string };
export const DQ_FIELDS = ['name_ar', 'latitude', 'longitude', 'address', 'site_type', 'site_scenario', 'sub_region', 'cluster_id', 'rf_survey_date', 'acquisition_date', 'project_phase'] as const;

export const useDataQualitySettings = () => useQuery({ queryKey: ['dq-settings'], queryFn: () => api.get<DataQualitySettings>('/settings/data-quality') });
export const useSetDataQualitySettings = () => {
  const qc = useQueryClient();
  return useMutation<DataQualitySettings, ApiError, { version: number } & DataQualityInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/data-quality', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['dq-settings'] }); void qc.invalidateQueries({ queryKey: ['dq-report'] }); },
  });
};
/** C5-8: GET/PUT /settings/data-quality/trends (the freshness, threshold and snapshot settings). */
export const useDataQualityTrendsSettings = () => useQuery({ queryKey: ['dq-trends-settings'], queryFn: () => api.get<DataQualityTrendsSettings>('/settings/data-quality/trends') });
export const useSetDataQualityTrendsSettings = () => {
  const qc = useQueryClient();
  return useMutation<DataQualityTrendsSettings, ApiError, { version: number } & DataQualityTrendsInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/data-quality/trends', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['dq-trends-settings'] }); void qc.invalidateQueries({ queryKey: ['dq-report'] }); },
  });
};
/** C5-8: GET /reports/data-quality/trend (the daily series of one check, with the day-over-day delta). */
export const useDataQualityTrend = (check: string, scope: string, registerKey: string, enabled: boolean) => useQuery({
  queryKey: ['dq-trend', check, scope, registerKey], enabled,
  queryFn: () => api.get<DataQualityTrendSeries>('/reports/data-quality/trend', { query: { check, scope, ...(registerKey ? { register_key: registerKey } : {}) } }),
});
/** C5-8: GET /reports/data-quality/alerts (a settings viewer only). */
export const useDataQualityAlerts = (check: string, enabled: boolean) => useQuery({
  queryKey: ['dq-alerts', check], enabled,
  queryFn: () => api.get<DataQualityAlerts>('/reports/data-quality/alerts', { query: { ...(check ? { check } : {}), limit: 10 } }),
});
/** C5-8: POST /reports/data-quality/snapshots/prune (weekly rollup after 90 days, retention delete). */
export const usePruneDataQualitySnapshots = () => {
  const qc = useQueryClient();
  return useMutation<{ deleted: number; rolled_up: number }, ApiError, void>({
    mutationFn: () => api.post('/reports/data-quality/snapshots/prune', {}),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['dq-trend'] }); },
  });
};
/** C5-9: GET/PUT /settings/data-quality/anomaly (the rolling-baseline settings). */
export const useDataQualityAnomalySettings = () => useQuery({ queryKey: ['dq-anomaly-settings'], queryFn: () => api.get<DataQualityAnomalySettings>('/settings/data-quality/anomaly') });
export const useSetDataQualityAnomalySettings = () => {
  const qc = useQueryClient();
  return useMutation<DataQualityAnomalySettings, ApiError, { version: number } & DataQualityAnomalyInput>({
    mutationFn: ({ version, ...body }) => api.put('/settings/data-quality/anomaly', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['dq-anomaly-settings'] }); void qc.invalidateQueries({ queryKey: ['dq-report'] }); },
  });
};
/** C5-9: GET /reports/data-quality/anomalies (a settings viewer only). */
export const useDataQualityAnomalies = (status: string, enabled: boolean) => useQuery({
  queryKey: ['dq-anomalies', status], enabled,
  queryFn: () => api.get<DataQualityAnomalies>('/reports/data-quality/anomalies', { query: { ...(status ? { status } : {}), limit: 20 } }),
});
/** C5-9: POST /reports/data-quality/anomalies/:id/acknowledge (a settings editor only, audited). */
export const useAcknowledgeDataQualityAnomaly = () => {
  const qc = useQueryClient();
  return useMutation<DataQualityAnomaly, ApiError, string>({
    mutationFn: (id) => api.post(`/reports/data-quality/anomalies/${id}/acknowledge`, {}),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['dq-anomalies'] }); void qc.invalidateQueries({ queryKey: ['dq-report'] }); },
  });
};
/** Read-only: GET /reports/data-quality (contract 0.15.538). `check` and `region` narrow it. */
export const useDataQualityReport = (check: string, region: string, enabled: boolean) => useQuery({
  queryKey: ['dq-report', check, region], enabled,
  queryFn: () => api.get<DataQualityReport>('/reports/data-quality', { query: { ...(check ? { check } : {}), ...(region ? { region_id: region } : {}) } }),
});
