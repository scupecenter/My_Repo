import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
export interface AdvancedOpsArea { enabled: boolean; [key: string]: unknown }
export interface QuorumPolicy {
  id: string; area: string; register_key: string | null; branch_key: string; name_en: string; name_ar: string;
  quorum_n: number; quorum_m: number; reject_n: number; value_field: string | null;
  value_min: number | string | null; value_max: number | string | null; currency: string | null;
  eligible_user_ids: string[]; is_active: boolean;
}
export type QuorumPolicyInput = Partial<Pick<QuorumPolicy, 'id' | 'register_key' | 'value_field' | 'value_min' | 'value_max' | 'currency'>> & {
  area: 'workflow_task'; name_en: string; name_ar: string; quorum_n: number; quorum_m: number; reject_n: number;
  eligible_user_ids: string[]; is_active: boolean; reason?: string;
};
export interface AdvancedOpsSettings {
  config: {
    approval_quorum: AdvancedOpsArea;
    vendor_sla: AdvancedOpsArea;
    document_review: AdvancedOpsArea;
    incident_investigation: AdvancedOpsArea;
  };
  /** 9124: the approval quorum policies of workflow tasks (area workflow_task). */
  policies?: QuorumPolicy[];
  version: number;
  can_edit: boolean;
  updated_at: string | null;
}

export const useAdvancedOps = () => useQuery({
  queryKey: ['advanced-ops'], retry: false,
  queryFn: () => api.get<AdvancedOpsSettings>('/settings/advanced-ops'),
});

export function useSaveAdvancedOps() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { config: AdvancedOpsSettings['config']; reason: string; version: number }) =>
      api.put<AdvancedOpsSettings>('/settings/advanced-ops', {
        body: { config: input.config, reason: input.reason }, version: input.version,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['advanced-ops'] }),
  });
}

/** 9124: creates or edits a quorum policy for workflow tasks (the live approval path reads it while the area is on). */
export function useSaveQuorumPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: QuorumPolicyInput) => api.post<QuorumPolicy>('/approval-quorum/policies', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['advanced-ops'] }),
  });
}
