import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** O&M metrics (999748, PR6): Uptime/MTTR/MTBF/SLA/DLP aging. Off by default. */
export interface OmMetricsReport {
  project_id: string;
  period_from: string;
  period_to: string;
  formula_version: number;
  period_hours: number;
  approved_maintenance_hours: number;
  downtime_hours: number;
  uptime_pct: number | null;
  uptime_target_pct: number;
  failures: number;
  mttr_hours: number | null;
  mtbf_hours: number | null;
  restored_total: number;
  restored_on_time: number;
  sla_compliance_pct: number | null;
  sla_response_pct: number | null;
  sla_by_priority: Record<string, {
    response_total: number; response_on_time: number; response_pct: number | null;
    resolution_total: number; resolution_on_time: number; resolution_pct: number | null;
  }>;
  dlp_aging: {
    bucket_0_30: number; bucket_31_60: number; bucket_61_90: number;
    bucket_91_plus: number; open_total: number;
  };
  ai_can_execute: false;
  snapshot_id?: string;
  computed_at?: string;
}

export function useOmMetrics(projectId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ['om-metrics', projectId, from, to],
    enabled: !!projectId,
    queryFn: () => api.get<OmMetricsReport>('/om/metrics', {
      query: { project_id: projectId ?? '', period_from: from, period_to: to },
    }),
  });
}

export function useOmMetricsSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { project_id: string; period_from: string; period_to: string }) =>
      api.post<OmMetricsReport>('/om/metrics/snapshots', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-metrics'] }),
  });
}

/** Items 36/40/46 (999753): energy/TCO summary + audit packs. */
export interface OmTcoSummary {
  can_execute: false;
  sources: { telemetry_readings: boolean; lease_obligations: boolean };
  energy_rows: { site_id: string | null; asset_id: string | null;
    fuel_litres: number | null; energy_kwh: number | null;
    specific_consumption_l_per_kwh: number | null; readings: number }[];
  lease_monthly_total: number | null;
}
export interface OmAuditPackRow {
  id: string; audience: string; status: string; pack_sha256: string;
  expires_at: string; created_at: string;
}
export function useOmTcoSummary() {
  return useQuery({ queryKey: ['om-tco-summary'],
    queryFn: () => api.get<OmTcoSummary>('/om/tco-summary') });
}
export function useOmAuditPacks() {
  return useQuery({ queryKey: ['om-audit-packs'],
    queryFn: () => api.get<{ can_execute: false; rows: OmAuditPackRow[] }>('/om/audit-packs') });
}
export function useOmAuditPackCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post('/om/audit-packs', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-audit-packs'] }),
  });
}
export function useOmAuditPackRevoke() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/om/audit-packs/${id}/revoke`, { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-audit-packs'] }),
  });
}
