import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { components } from './schema';

/** Personal record templates (contract 0.15.621). Everything here is the caller's own. */
export type RecordTemplate = components['schemas']['RecordTemplate'];
export type RecordTemplateInput = components['schemas']['RecordTemplateInput'];

export const useRecordTemplates = (registerKey: string, enabled = true) =>
  useQuery({ queryKey: ['record-templates', registerKey], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<{ items: RecordTemplate[] }>('/record-templates', { query: { register_key: registerKey } }).then((r) => r.items) });

export function useRecordTemplateOps(registerKey: string) {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['record-templates', registerKey] });
  return {
    save: useMutation<RecordTemplate, ApiError, RecordTemplateInput>({ mutationFn: (body) => api.post('/record-templates', { body }), onSuccess: settle }),
    archive: useMutation<RecordTemplate, ApiError, string>({ mutationFn: (id) => api.post(`/record-templates/${id}/archive`), onSuccess: settle }),
    /** Migration 10031 (M5-3): mark one of my templates as the default for its register. */
    setDefault: useMutation<RecordTemplate, ApiError, string>({ mutationFn: (id) => api.post(`/record-templates/${id}/default`), onSuccess: settle }),
    /** Migration 10031 (M5-3): clear my default for this register. */
    clearDefault: useMutation<{ register_key: string; is_default: boolean; template_id: string | null }, ApiError, void>({ mutationFn: () => api.post('/record-templates/clear-default', { body: { register_key: registerKey } }), onSuccess: settle }),
  };
}

/** Migration 10031 (M5-3): the program-level default of a register (P5-2), if one is set. */
export type ProjectRecordDefault = components['schemas']['ProjectRecordDefault'];
export const useProjectRecordDefault = (registerKey: string, enabled = true) =>
  useQuery({ queryKey: ['project-record-default', registerKey], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<ProjectRecordDefault | null>('/record-templates/project-default', { query: { register_key: registerKey } }) });
export function useProjectRecordDefaultOps(registerKey: string) {
  const qc = useQueryClient();
  const settle = () => void qc.invalidateQueries({ queryKey: ['project-record-default', registerKey] });
  return {
    /** Set (or replace) the program-level default from a template's values. System Admin only. */
    set: useMutation<ProjectRecordDefault, ApiError, { record_type: string | null; data: Record<string, unknown>; reason: string }>({ mutationFn: (body) => api.post('/record-templates/project-default', { body: { register_key: registerKey, ...body } }), onSuccess: settle }),
    /** Clear the program-level default. System Admin only. */
    clear: useMutation<{ register_key: string; data: null }, ApiError, string>({ mutationFn: (reason) => api.post('/record-templates/project-default/clear', { body: { register_key: registerKey, reason } }), onSuccess: settle }),
  };
}
