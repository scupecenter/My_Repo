import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { components } from './schema';

/** 0.15.4265 (FT-04): recurring tasks. One rule per task; the hourly tick resets a finished task to open. */
type S = components['schemas'];
export type RecurringRule = S['RecurringRule'];
export type RecurringRuleInput = S['RecurringRuleInput'];

const KEY = ['recurringTasks'] as const;

export const useRecurringRules = () => useQuery({ queryKey: KEY, queryFn: () => api.get<S['RecurringRules']>('/recurring-tasks') });

function useRefresh() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: KEY }); void qc.invalidateQueries({ queryKey: ['task-checklist'] }); void qc.invalidateQueries({ queryKey: ['tasks'] }); };
}

/** A new rule has no version: `If-Match: *`. */
export function useCreateRecurringRule() {
  const done = useRefresh();
  return useMutation<RecurringRule, ApiError, RecurringRuleInput>({
    mutationFn: (body) => api.post('/recurring-tasks', { body, headers: { 'If-Match': '*' } }),
    onSettled: done,
  });
}

export function useSaveRecurringRule() {
  const done = useRefresh();
  return useMutation<RecurringRule, ApiError, { id: string; version: number; body: RecurringRuleInput }>({
    mutationFn: ({ id, version, body }) => api.put(`/recurring-tasks/${id}`, { version, body }),
    onSettled: done,
  });
}

export function useDeleteRecurringRule() {
  const done = useRefresh();
  return useMutation<{ deleted: boolean; id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`/recurring-tasks/${id}`, { body: { reason } }),
    onSettled: done,
  });
}

/** Resets the task now (409 while it is still open). */
export function useRunRecurringRule() {
  const done = useRefresh();
  return useMutation<{ id: string; next_run_at: string; cycles: number }, ApiError, string>({
    mutationFn: (id) => api.post(`/recurring-tasks/${id}/run`),
    onSettled: done,
  });
}
