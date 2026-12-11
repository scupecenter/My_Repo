import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

export type RoleLevel = 'executive' | 'pmo' | 'delivery';

export interface RoleDepth {
  domains: string[];
  max_drill_depth: number;
  show_variances: boolean;
  show_audit: boolean;
  allow_record_drill: boolean;
}

export interface VisibilityMembership {
  portfolio_key: string;
  project_key: string;
  role_level: RoleLevel;
  depth: RoleDepth;
}

export interface PmoTypeDepth {
  type: 'supportive' | 'controlling' | 'directive' | 'strategic';
  max_drill_depth: number;
  show_variances: boolean;
  show_audit: boolean;
  allow_record_drill: boolean;
  compliance_mandatory: boolean;
  direct_management: boolean;
}

export interface ReportVisibility {
  pmo_type: PmoTypeDepth;
  memberships: VisibilityMembership[];
  role_depth: Record<RoleLevel, RoleDepth>;
  viewer_regions: number[] | null;
}

export interface ReconciliationItem {
  report_view_id: string;
  report_name: string;
  metric_key: string;
  source: string;
  status: 'unchecked' | 'ok' | 'missing_metric' | 'unregistered_metric' | 'stale';
  last_checked_at: string | null;
  last_detail: Record<string, unknown>;
}

export interface ReconcileResult {
  status: 'ok' | 'drift' | 'deferred';
  checked_at: string;
  missing_metric: string[];
  unregistered_metric: string[];
  stale: number;
  detail?: string;
}

/** Role visibility + PMO-type depth + single-engine reconciliation (R1-8, P1-13/P1-17/P1-14; 0.15.10140). */
export const useReportVisibility = (enabled = true) =>
  useQuery({
    queryKey: ['report-visibility'],
    enabled,
    retry: false,
    queryFn: () => api.get<ReportVisibility>('/reports/visibility'),
  });

export const usePmoTypeDepth = (enabled = true) =>
  useQuery({
    queryKey: ['report-visibility-depth'],
    enabled,
    retry: false,
    queryFn: () => api.get<PmoTypeDepth>('/reports/visibility/depth'),
  });

export const useReconciliation = (enabled = true) =>
  useQuery({
    queryKey: ['report-reconciliation'],
    enabled,
    retry: false,
    queryFn: () => api.get<{ items: ReconciliationItem[] }>('/reports/visibility/reconciliation').then((r) => r.items),
  });

export const useRunReconciliation = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ReconcileResult>('/reports/visibility/reconciliation/run', {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-reconciliation'] }),
  });
};

export const useSetRoleDepth = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ level, body }: { level: RoleLevel; body: RoleDepth & { reason: string } }) =>
      api.put(`/reports/visibility/roles/${level}`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['report-visibility'] }),
  });
};
