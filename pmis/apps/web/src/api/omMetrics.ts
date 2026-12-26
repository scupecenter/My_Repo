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

