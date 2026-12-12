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
  const settle = () => {
    void qc.invalidateQueries({ queryKey: ['record-templates', registerKey] });
    void qc.invalidateQueries({ queryKey: ['record-resolved-default', registerKey] });
  };
  return {
    save: useMutation<RecordTemplate, ApiError, RecordTemplateInput>({ mutationFn: (body) => api.post('/record-templates', { body }), onSuccess: settle }),
    /** Migration 10501 (C5-3): hiding a default answers a suggested alternative (or no_alternative). */
    archive: useMutation<RecordTemplate, ApiError, string>({ mutationFn: (id) => api.post(`/record-templates/${id}/archive`), onSuccess: settle }),
    /** Migration 10031 (M5-3), scoped by 10501 (C5-3): mark one of my templates as the default of a scope (a record type, or null for the whole register; omitted = the template's own type). */
    setDefault: useMutation<RecordTemplate, ApiError, { id: string; record_type?: string | null }>({ mutationFn: ({ id, record_type }) => api.post(`/record-templates/${id}/default`, record_type === undefined ? {} : { body: { record_type } }), onSuccess: settle }),
    /** Migration 10031 (M5-3), scoped by 10501 (C5-3): clear my default of one scope (null = register-wide). */
    clearDefault: useMutation<{ register_key: string; record_type: string | null; is_default: boolean; template_id: string | null }, ApiError, string | null | undefined>({ mutationFn: (record_type) => api.post('/record-templates/clear-default', { body: record_type === undefined ? { register_key: registerKey } : { register_key: registerKey, record_type } }), onSuccess: settle }),
    /** Migration 10501 (C5-3): report that a default filled the form (use count and audit; sent only while the audit_applied setting is on). */
    markApplied: useMutation<{ register_key: string; source: string; use_count: number | null }, ApiError, { record_type: string | null; source: string; template_id: string | null }>({ mutationFn: (body) => api.post('/record-templates/applied', { body: { register_key: registerKey, ...body } }) }),
  };
}

/** Migration 10501 (C5-3): the resolved default and the inheritance chain, most specific first:
 * explicit template > my default for this record type > my register-wide default > project default > portfolio default > empty. */
export type ResolvedDefaultEntry = components['schemas']['ResolvedDefaultEntry'];
export type ResolvedRecordDefault = components['schemas']['ResolvedRecordDefault'];
export const useResolvedRecordDefault = (registerKey: string, recordType: string | null, enabled = true) =>
  useQuery({ queryKey: ['record-resolved-default', registerKey, recordType ?? ''], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<ResolvedRecordDefault>('/record-templates/resolved-default', { query: recordType ? { register_key: registerKey, record_type: recordType } : { register_key: registerKey } }) });

/** Migration 10501 (C5-3): the portfolio default inherited by projects (type scope first, then register-wide). */
export type PortfolioRecordDefault = components['schemas']['PortfolioRecordDefault'];
export const usePortfolioRecordDefault = (registerKey: string, recordType: string | null, enabled = true) =>
  useQuery({ queryKey: ['portfolio-record-default', registerKey, recordType ?? ''], enabled, retry: false, staleTime: 30_000, queryFn: () => api.get<PortfolioRecordDefault | null>('/record-templates/portfolio-default', { query: recordType ? { register_key: registerKey, record_type: recordType } : { register_key: registerKey } }) });
export function usePortfolioRecordDefaultOps(registerKey: string) {
  const qc = useQueryClient();
  const settle = () => {
    void qc.invalidateQueries({ queryKey: ['portfolio-record-default', registerKey] });
    void qc.invalidateQueries({ queryKey: ['record-resolved-default', registerKey] });
  };
  return {
    /** Set (or replace) the portfolio default of a scope from a template's values. System Admin only. */
    set: useMutation<PortfolioRecordDefault, ApiError, { record_type: string | null; data: Record<string, unknown>; reason: string }>({ mutationFn: (body) => api.post('/record-templates/portfolio-default', { body: { register_key: registerKey, ...body } }), onSuccess: settle }),
    /** Clear the portfolio default of one scope. System Admin only. */
    clear: useMutation<{ register_key: string; record_type: string | null; data: null }, ApiError, { record_type: string | null; reason: string }>({ mutationFn: (body) => api.post('/record-templates/portfolio-default/clear', { body: { register_key: registerKey, ...body } }), onSuccess: settle }),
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
