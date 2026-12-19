import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface DrillTrailStep { label: string; path: string }
export interface DrillDownResult { kind: string; id: string; path: string; title: string; summary: string; trail: DrillTrailStep[] }

export interface ReportLayoutColumn { code: string; width: number }
export interface ReportLayout { columns: ReportLayoutColumn[]; print_columns: ReportLayoutColumn[] | null }

/** GET /exports/drill/:kind/:id (migration 10101): a report row target, grants re-checked on open. */
export const useDrillDown = (kind: string, id: string) => useQuery({
  queryKey: ['drillDown', kind, id],
  queryFn: () => api.get<DrillDownResult>(`/exports/drill/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`),
  enabled: Boolean(kind && id),
});

/** GET /exports/layouts/by-key/by-key/:report_key (migration 10101): the caller's saved layout for a report. */
export const useReportLayout = (reportKey: string) => useQuery({
  queryKey: ['reportLayout', reportKey],
  queryFn: () => api.get<{ layout: ReportLayout | null }>(`/exports/layouts/by-key/${encodeURIComponent(reportKey)}`).then((r) => r.layout),
  enabled: Boolean(reportKey),
});

export const useSaveReportLayout = () => {
  const qc = useQueryClient();
  return useMutation<{ layout: ReportLayout }, ApiError, { key: string; layout: ReportLayout }>({
    mutationFn: ({ key, layout }) => api.put(`/exports/layouts/by-key/${encodeURIComponent(key)}`, { body: layout }),
    onSettled: (_d, _e, v) => void qc.invalidateQueries({ queryKey: ['reportLayout', v.key] }),
  });
};

export const useDeleteReportLayout = () => {
  const qc = useQueryClient();
  return useMutation<{ layout: null }, ApiError, string>({
    mutationFn: (key) => api.del(`/exports/layouts/by-key/${encodeURIComponent(key)}`),
    onSettled: (_d, _e, key) => void qc.invalidateQueries({ queryKey: ['reportLayout', key] }),
  });
};
