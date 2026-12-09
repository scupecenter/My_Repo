import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type TaskReminder = S['TaskReminder'];

const key = (taskId: string) => ['task-reminder', taskId] as const;

/** Features review C7 (0.15.9581): the caller's personal reminder on a task — theirs alone, never approval-blocking. */
export const useTaskReminder = (taskId: string) =>
  useQuery({ queryKey: key(taskId), queryFn: () => api.get<{ reminder: TaskReminder | null }>(`/tasks/${taskId}/reminder`) });

export function useSetTaskReminder(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { remind_at: string; note?: string | null }) => api.put<{ reminder: TaskReminder }>(`/tasks/${taskId}/reminder`, { body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(taskId) }),
  });
}

export function useClearTaskReminder(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del<void>(`/tasks/${taskId}/reminder`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(taskId) }),
  });
}
