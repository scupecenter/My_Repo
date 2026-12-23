import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './client';

/** Unified Document & Template Engine (12703): one client over /document-engine and its settings door. */
export interface DocumentEngineSettings {
  enabled: boolean; template_generation: boolean; import_enabled: boolean; master_import_enabled: boolean;
  export_enabled: boolean; scheduled_exports_enabled: boolean; unattended_schedules: boolean;
  require_preview_before_apply: boolean; require_approval: boolean; allow_rollback: boolean;
  rollback_window_hours: number; mapping_wizard_enabled: boolean; mapping_min_score_percent: number;
  cleanup_whitespace: boolean; cleanup_dates: boolean; cleanup_lists: boolean; max_preview_rows: number;
  max_schedules_per_user: number; schedule_min_interval_hours: number; audit_retention_days: number;
  job_retention_days: number; notify_on_done: boolean; notify_on_failure: boolean;
  version: number; can_edit: boolean;
}
export type DocumentEngineSettingsInput = Omit<DocumentEngineSettings, 'version' | 'can_edit'>;

export interface DocumentEngineCatalogue {
  settings: DocumentEngineSettings;
  templates: { template_id: string; name_en: string; name_ar?: string | null; register_key?: string | null; stream?: string | null; current_version: number }[];
  import_profiles: unknown[];
  template_kinds: unknown[];
  export_kinds: { key: string; label_en?: string; formats?: string[] }[];
  legacy_doors: { key: string; route: string; role: string }[];
  lifecycle: string[];
}

export interface DocumentEngineSchedule {
  id: string; name: string; export_kind: string; format: string | null; cadence: string;
  hour: number; minute: number; weekday: number | null; month_day: number | null;
  enabled: boolean; unattended: boolean; next_run_at: string; last_run_at: string | null;
  last_error: string | null; run_count: number; version: number;
}

const KEY = 'document-engine';

export const useDocumentEngineCatalogue = () =>
  useQuery({ queryKey: [KEY, 'catalogue'], queryFn: () => api.get<DocumentEngineCatalogue>('/document-engine/catalogue') });

export const useDocumentEngineSettings = () =>
  useQuery({ queryKey: [KEY, 'settings'], queryFn: () => api.get<DocumentEngineSettings>('/settings/document-engine') });

export function useSaveDocumentEngineSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { version: number; body: DocumentEngineSettingsInput & { reason: string } }) =>
      api.put<DocumentEngineSettings>('/settings/document-engine', { body: v.body, version: v.version }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [KEY] }); },
  });
}

export const useDocumentEngineSchedules = () =>
  useQuery({
    queryKey: [KEY, 'schedules'],
    queryFn: () => api.get<{ items: DocumentEngineSchedule[]; legacy_export_schedules: unknown[] }>('/document-engine/schedules'),
  });

export const useDocumentEngineJobs = () =>
  useQuery({ queryKey: [KEY, 'jobs'], queryFn: () => api.get<{ items: Record<string, unknown>[] }>('/document-engine/jobs') });

export const useDocumentEngineAudit = () =>
  useQuery({ queryKey: [KEY, 'audit'], queryFn: () => api.get<{ items: Record<string, unknown>[] }>('/document-engine/audit') });

export function useSaveDocumentEngineSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<DocumentEngineSchedule>('/document-engine/schedules', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [KEY, 'schedules'] }); },
  });
}

export function useDeleteDocumentEngineSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/document-engine/schedules/${id}`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [KEY, 'schedules'] }); },
  });
}

export function useRunDocumentEngineSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/document-engine/schedules/${id}/run`),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [KEY] }); },
  });
}

/** Generate the system template for a register (signed identity, values-only return). */
export const downloadDocumentEngineTemplate = (templateId: string, prefill = false) =>
  downloadFile(`/document-engine/templates/${templateId}/download`, prefill ? { prefill: true } : undefined);
