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

/** Governance (11711): definition versions, approval workflow, quality monitor. */
export interface GovernanceSettings {
  versioning_enabled: boolean; approval_required: boolean; separation_of_duties: boolean;
  require_approved_for_certification: boolean; max_versions_per_report: number;
  quality_monitor_enabled: boolean; quality_history_days: number; quality_flap_changes: number;
  quality_stale_warning_days: number; version: number; can_edit: boolean;
}
export interface ReportVersion {
  id: string; report_key: string; version: number; definition: Record<string, unknown>;
  definition_hash: string; status: 'draft' | 'in_review' | 'approved' | 'rejected' | 'superseded';
  author_id: string | null; note: string | null; decided_by: string | null; decided_at: string | null;
  published_at: string | null; published: boolean;
  decision_note: string | null; created_at: string;
}
export const useGovernanceSettings = () => useQuery({
  queryKey: ['report-governance-settings'], retry: false,
  queryFn: () => api.get<GovernanceSettings>('/reports/source-index/governance/settings'),
});
export const useSaveGovernanceSettings = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { version: number; reason: string; settings: Omit<GovernanceSettings, 'version' | 'can_edit'> }) =>
      api.put<GovernanceSettings>('/reports/source-index/governance/settings', { version: body.version, body: { ...body.settings, reason: body.reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-governance-settings'] }),
  });
};
export const useReportVersions = (reportKey: string, enabled = true) => useQuery({
  queryKey: ['report-versions', reportKey], enabled: enabled && reportKey.length > 0, retry: false,
  queryFn: () => api.get<{ report_key: string; approved_version: number | null; published_version: number | null; certified_version: number | null; certification_stale: boolean; items: ReportVersion[]; log: { action: string; created_at: string; note: string | null }[] }>(
    `/reports/source-index/versions/${reportKey}`),
});
const versionMutation = <T,>(reportKey: string, fn: (body: T) => Promise<ReportVersion>) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-versions', reportKey] }) });
};
export const useCreateReportVersion = (reportKey: string) =>
  versionMutation(reportKey, (body: { definition: Record<string, unknown>; note?: string }) =>
    api.post<ReportVersion>(`/reports/source-index/versions/${reportKey}`, { body }));
export const useSubmitReportVersion = (reportKey: string) =>
  versionMutation(reportKey, (id: string) => api.post<ReportVersion>(`/reports/source-index/version/${id}/submit`, { body: {} }));
export const useDecideReportVersion = (reportKey: string) =>
  versionMutation(reportKey, (body: { id: string; approve: boolean; note?: string; reason: string }) =>
    api.post<ReportVersion>(`/reports/source-index/version/${body.id}/${body.approve ? 'approve' : 'reject'}`, { body: { note: body.note, reason: body.reason } }));
export const useRollbackReportVersion = (reportKey: string) =>
  versionMutation(reportKey, (body: { version: number; reason: string }) =>
    api.post<ReportVersion>(`/reports/source-index/versions/${reportKey}/rollback`, { body }));
export interface QualityMonitorSource {
  source_key: string; register_key: string; current_status: 'ok' | 'warning' | 'critical';
  measurements: number; changes: number;
  summary: { current: string | null; changes: number; flapping: boolean; critical_since: string | null; alerts: string[] };
}
export const useQualityMonitor = (days = 30) => useQuery({
  queryKey: ['report-quality-monitor', days], retry: false,
  queryFn: () => api.get<{ days: number; sources: QualityMonitorSource[] }>(`/reports/source-index/quality-monitor?days=${days}`),
});
