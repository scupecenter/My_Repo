import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export interface SourceStat {
  source_key: string;
  register_key: string;
  row_count: number | null;
  last_updated_at: string | null;
  stale: boolean;
  quality_status: 'ok' | 'warning' | 'critical';
  quality_measured_at: string | null;
}

export interface SourceIndexSettings {
  show_row_count: boolean;
  show_last_updated: boolean;
  show_quality: boolean;
  stale_days: number;
  certification_duration_days: number;
  certification_review_warning_days: number;
  certifier_role: string;
  version: number;
}

export interface Certification {
  report_key: string;
  status: 'uncertified' | 'requested' | 'certified' | 'revoked' | 'expired';
  certified: boolean;
  certified_by?: string | null;
  certified_at?: string | null;
  expires_at?: string | null;
  note?: string | null;
  log?: { action: string; actor_id: string | null; note: string | null; created_at: string }[];
}

export interface LineageGraph {
  report_key: string;
  nodes: { id: string; kind: 'source' | 'column' | 'transform' | 'report'; label: string; source_key?: string }[];
  edges: { from: string; to: string }[];
  snapshot: boolean;
}

/** Source index governance (C1-14, migration 10321): freshness, quality, certified reports, lineage. */
export const useSourceIndex = (keys?: string[], enabled = true) =>
  useQuery({
    queryKey: ['report-source-index', keys?.join(',') ?? ''],
    enabled,
    retry: false,
    queryFn: () =>
      api.get<{ settings: SourceIndexSettings; sources: SourceStat[] }>(
        `/reports/source-index${keys?.length ? `?keys=${keys.join(',')}` : ''}`,
      ),
  });

export const useRefreshSource = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sourceKey: string) => api.post<SourceStat>(`/reports/source-index/${sourceKey}/refresh`, { body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-source-index'] }),
  });
};

export const useCertification = (reportKey: string, enabled = true) =>
  useQuery({
    queryKey: ['report-certification', reportKey],
    enabled: enabled && reportKey.length > 0,
    retry: false,
    queryFn: () => api.get<Certification>(`/reports/source-index/certifications/${reportKey}`),
  });

export const useRequestCertification = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { note?: string }) => api.post<Certification>(`/reports/source-index/certifications/${reportKey}/request`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-certification', reportKey] }),
  });
};

export const useGrantCertification = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { note?: string; reason: string }) => api.post<Certification>(`/reports/source-index/certifications/${reportKey}/grant`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-certification', reportKey] }),
  });
};

export const useRevokeCertification = (reportKey: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { note?: string; reason: string }) => api.post<Certification>(`/reports/source-index/certifications/${reportKey}/revoke`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-certification', reportKey] }),
  });
};

export const useLineage = (reportKey: string, visible?: string[], enabled = true) =>
  useQuery({
    queryKey: ['report-lineage', reportKey, visible?.join(',') ?? ''],
    enabled: enabled && reportKey.length > 0,
    retry: false,
    queryFn: () =>
      api.get<LineageGraph>(
        `/reports/source-index/lineage/${reportKey}${visible?.length ? `?visible=${visible.join(',')}` : ''}`,
      ),
  });
