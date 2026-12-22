import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** FR-8 (migration 1097): the scheduler registry — one row per named tick of the scheduler loop, toggled from Logs > Job runs. */
type JobRegistryRow = { code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean; updated_at: string | null; updated_by_name: string | null };
type RegistryDoor = { version: number; can_edit: boolean; items: JobRegistryRow[] };

export const useJobRegistry = () =>
  useQuery({ queryKey: ['job-registry'], queryFn: () => api.get<RegistryDoor>('/settings/job-registry') });

export function useSaveJobRegistry() {
  const qc = useQueryClient();
  return useMutation<RegistryDoor, ApiError, { version: number; jobs: { code: string; is_active: boolean }[]; reason: string }>({
    mutationFn: ({ version, jobs, reason }) => api.put<RegistryDoor>('/settings/job-registry', { version, body: { jobs, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['job-registry'] }); },
  });
}

/** Point 26: the background-job monitor and its operator controls. */
export interface JobMonitorControls {
  automation_enabled: boolean; concurrency: number; retry_base_minutes: number;
  retry_max_attempts: number; retention_days: number; version: number; updated_at: string;
}
export interface JobMonitor {
  controls: JobMonitorControls;
  counts_24h: { running: number; ok: number; failed: number; skipped: number };
  running_now: { name: string; started_at: string; host: string | null }[];
  oldest_running_at: string | null;
  codes: { name: string; last_started_at: string; last_outcome: string; failures_7d: number; runs_7d: number; is_active: boolean }[];
  loops: { code: string; is_active: boolean; last_started_at: string | null; last_outcome: string | null; failures_7d: number }[];
  retry_preview: { attempt: number; delay_minutes: number }[];
}
export const useJobMonitor = () =>
  useQuery({ queryKey: ['job-monitor'], queryFn: () => api.get<JobMonitor>('/settings/job-monitor') });
export function useSaveJobMonitorControls() {
  const qc = useQueryClient();
  return useMutation<JobMonitorControls, ApiError, Omit<JobMonitorControls, 'updated_at'> & { reason: string }>({
    mutationFn: (body) => api.put<JobMonitorControls>('/settings/job-monitor', { body }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['job-monitor'] }); },
  });
}
