import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type MilestoneItem = S['MilestoneItem'];
export type MilestoneList = S['MilestoneList'];

/** FT-12: user-flagged tasks and register records, soonest first, outside the site workflow. */
export const useMilestones = () =>
  useQuery({ queryKey: ['milestones'], queryFn: () => api.get<MilestoneList>('/milestones').then((r) => r.items) });

/** Mark or unmark a task as a milestone. The flag is light display state: no If-Match version bump. */
export function useSetTaskMilestone(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (is_milestone: boolean) => api.patch<{ task_id: string; is_milestone: boolean }>(`/tasks/${taskId}/milestone`, { body: { is_milestone } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['milestones'] });
      void qc.invalidateQueries({ queryKey: ['task', taskId] });
    },
  });
}

/** Mark or unmark a register record as a milestone (set on every version of the logical record). */
export function useSetRecordMilestone(registerKey: string, recordId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (is_milestone: boolean) => api.patch<{ record_id: string; entity_id: string; is_milestone: boolean }>(`/registers/${registerKey}/records/${recordId}/milestone`, { body: { is_milestone } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['milestones'] });
      void qc.invalidateQueries({ queryKey: ['register-record', registerKey, recordId] });
      void qc.invalidateQueries({ queryKey: ['register-records', registerKey] });
    },
  });
}
