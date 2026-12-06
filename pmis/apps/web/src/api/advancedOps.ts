import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
export interface AdvancedOpsArea { enabled: boolean; [key: string]: unknown }
export interface AdvancedOpsSettings {
  config: {
    approval_quorum: AdvancedOpsArea;
    vendor_sla: AdvancedOpsArea;
    document_review: AdvancedOpsArea;
    incident_investigation: AdvancedOpsArea;
  };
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
