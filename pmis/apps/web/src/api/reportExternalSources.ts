import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

export interface ReportExternalSource {
  id: string; code: string; name_en: string; name_ar: string;
  project_id: string | null; region_id: number | null;
  endpoint_url: string; auth_header: string; has_secret: boolean;
  enabled: boolean; refresh_minutes: number;
  last_test_status: string | null; last_test_at: string | null; last_test_detail: string | null;
  last_read_at: string | null; last_read_status: string | null;
  version: number; updated_at: string;
}

export interface ReportExternalRead {
  id: string; code: string; status: 'ok' | 'blocked' | 'failed';
  detail: string; http_status: number | null; as_of: string; data: unknown;
}

export interface ReportExternalSourceSave {
  id: string | null; code: string; name_en: string; name_ar: string;
  project_id: string | null; region_id: number | null;
  endpoint_url: string; auth_header: string;
  secret?: string; clear_secret: boolean;
  enabled: boolean; refresh_minutes: number; reason: string;
}

/** DIRECT-ACT-47 (migration 10102): external data sources for the Report Center dashboards. The sealed secret is never returned. */
export const useReportExternalSources = () => useQuery({
  queryKey: ['reportExternalSources'],
  queryFn: () => api.get<{ sources: ReportExternalSource[] }>('/exports/external-sources'),
  retry: false,
});

export const useVisibleReportExternalSources = () => useQuery({
  queryKey: ['reportExternalSourcesVisible'],
  queryFn: () => api.get<{ sources: ReportExternalSource[] }>('/exports/external-sources/visible'),
  retry: false,
});

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['reportExternalSources'] });
  void qc.invalidateQueries({ queryKey: ['reportExternalSourcesVisible'] });
};

export const useSaveReportExternalSource = () => {
  const qc = useQueryClient();
  return useMutation<ReportExternalSource, ApiError, ReportExternalSourceSave>({
    mutationFn: (body) => api.put('/exports/external-sources', { body }),
    onSettled: () => refresh(qc),
  });
};

export const useTestReportExternalSource = () => {
  const qc = useQueryClient();
  return useMutation<ReportExternalSource & { test_status: string; test_detail: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/exports/external-sources/${id}/test`, { body: { reason } }),
    onSettled: () => refresh(qc),
  });
};

export const useDeleteReportExternalSource = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string; deleted: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/exports/external-sources/${id}`, { body: { reason } }),
    onSettled: () => refresh(qc),
  });
};

export const useReadReportExternalSource = () => useMutation<ReportExternalRead, ApiError, string>({
  mutationFn: (id) => api.get(`/exports/external-sources/${id}/read`),
});
