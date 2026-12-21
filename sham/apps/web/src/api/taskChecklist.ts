import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

type S = components['schemas'];
export type TaskChecklist = S['TaskChecklist'];
export type TaskChecklistItem = S['TaskChecklistItem'];

const key = (taskId: string) => ['task-checklist', taskId] as const;

/** N-067 part 2: the checklist of a task and a tick on each item. */
export const useTaskChecklist = (taskId: string) =>
  useQuery({ queryKey: key(taskId), queryFn: () => api.get<TaskChecklist>(`/tasks/${taskId}/checklist`) });

export function useAddChecklistItem(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => api.post<TaskChecklistItem>(`/tasks/${taskId}/checklist`, { body: { label } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(taskId) }),
  });
}

export function useSetChecklistItem(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) => api.patch<TaskChecklistItem>(`/tasks/${taskId}/checklist/${id}`, { body: { done } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(taskId) }),
  });
}

export function useRemoveChecklistItem(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<void>(`/tasks/${taskId}/checklist/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key(taskId) }),
  });
}
