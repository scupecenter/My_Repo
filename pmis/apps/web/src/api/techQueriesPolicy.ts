import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 8104: the Technical Queries & Submittals SLA policy (Settings > Alerts > Policy). Off by default. */
export interface TechQueriesPolicy {
  enabled: boolean;
  review_sla_days: number;
  warn_days: number[];
  block_linked_task: boolean;
  expiry_lead_days: number[];
  open_statuses: string[];
  version: number;
  updated_at?: string;
  updated_by?: { id: string; display_name: string; employee_id: string | null };
}
export type TechQueriesPolicyInput = Omit<TechQueriesPolicy, 'version' | 'updated_at' | 'updated_by'>;

export const useTechQueriesPolicy = () =>
  useQuery({ queryKey: ['tech-queries-policy'], retry: false, queryFn: () => api.get<TechQueriesPolicy>('/settings/tech-queries-policy') });

/** PUT /settings/tech-queries-policy: admin.settings edit for all regions, a reason and If-Match. */
export function useSaveTechQueriesPolicy() {
  const qc = useQueryClient();
  return useMutation<TechQueriesPolicy, ApiError, TechQueriesPolicyInput & { version: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put<TechQueriesPolicy>('/settings/tech-queries-policy', { version, body }),
    onSuccess: (r) => qc.setQueryData(['tech-queries-policy'], r),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['tech-queries-policy'] }),
  });
}
