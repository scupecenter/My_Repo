import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 9886: the due-date overdue escalation policy (Settings > Alerts > Policy). Off by default; email/push stay off. */
export interface DueDateEscalation {
  enabled: boolean;
  overdue_days: number[];
  escalate_after_days: number;
  quiet_start: number;
  quiet_end: number;
  channels: { in_app: boolean; email: boolean; push: boolean };
  version: number;
  updated_at?: string;
  updated_by?: { id: string; display_name: string; employee_id: string | null };
}
export type DueDateEscalationInput = Omit<DueDateEscalation, 'version' | 'updated_at' | 'updated_by'>;

export const useDueDateEscalation = () =>
  useQuery({ queryKey: ['due-date-escalation'], retry: false, queryFn: () => api.get<DueDateEscalation>('/settings/due-date-escalation') });

/** PUT /settings/due-date-escalation: admin.settings edit for all regions, a reason and If-Match. */
export function useSaveDueDateEscalation() {
  const qc = useQueryClient();
  return useMutation<DueDateEscalation, ApiError, DueDateEscalationInput & { version: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put<DueDateEscalation>('/settings/due-date-escalation', { version, body }),
    onSuccess: (r) => qc.setQueryData(['due-date-escalation'], r),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['due-date-escalation'] }),
  });
}
