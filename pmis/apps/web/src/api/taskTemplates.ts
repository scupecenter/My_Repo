import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';
import type { TaskDetail } from './types';

type S = components['schemas'];
export type TaskTemplate = S['TaskTemplate'];
export type TaskTemplateSaveInput = S['TaskTemplateSaveInput'];
export type TaskTemplateApplyInput = S['TaskTemplateApplyInput'];
export type TaskTemplateApplyResult = { task: TaskDetail; applied: S['TaskTemplateApplyResult']['applied'] };

const key = (taskCode: string) => ['task-templates', taskCode] as const;

/** FT-21: reusable task templates — save a task as a template, apply one to a task. Everything here is the caller's own. */
export const useTaskTemplates = (taskCode: string, enabled = true) =>
  useQuery({ queryKey: key(taskCode), enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<{ items: TaskTemplate[] }>('/task-templates', { query: { task_code: taskCode } }).then((r) => r.items) });

export function useTaskTemplateOps(taskCode: string) {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: key(taskCode) });
  return {
    save: useMutation<TaskTemplate, ApiError, TaskTemplateSaveInput>({ mutationFn: (body) => api.post('/task-templates', { body }), onSuccess: settle }),
    apply: useMutation<TaskTemplateApplyResult, ApiError, { id: string; body: TaskTemplateApplyInput }>({
      mutationFn: ({ id, body }) => api.post(`/task-templates/${id}/apply`, { body }),
      onSuccess: () => { settle(); void qc.invalidateQueries({ queryKey: ['task'] }); void qc.invalidateQueries({ queryKey: ['task-checklist'] }); },
    }),
    archive: useMutation<TaskTemplate, ApiError, string>({ mutationFn: (id) => api.post(`/task-templates/${id}/archive`), onSuccess: settle }),
  };
}
