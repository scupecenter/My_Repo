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

/** Durable job engine (99995/99996): monitor, full settings, dead letter and circuits from Logs > Job runs. */
export type DurableCircuitSettings = {
  enabled: boolean; failure_threshold: number; open_seconds: number;
  half_open_probes: number; success_threshold: number; alert: boolean;
};
export type DurableJobSettings = {
  enabled: boolean; concurrency: number; poll_ms: number; lease_seconds: number;
  retention_days: number; default_max_attempts: number;
  backoff_base_seconds: number; backoff_cap_seconds: number;
  circuit: DurableCircuitSettings; version: number;
};
export type DurableJobStat = { queue: string; status: string; count: number; oldest_due_at: string | null };
export type DurableCircuit = {
  queue: string; kind: string; state: 'closed' | 'open' | 'half_open' | 'disabled';
  consecutive_failures: number; half_open_successes: number;
  opened_at: string | null; last_error: string | null; updated_at: string;
};
export type DurableDeadJob = {
  id: string; queue: string; kind: string; attempts: number; max_attempts: number;
  last_error: string | null; created_at: string; dead_at: string;
};
export type DurableJobMonitor = {
  settings: DurableJobSettings; version: number; loop_on: boolean; can_edit: boolean;
  stats: DurableJobStat[]; circuits: DurableCircuit[]; dead: DurableDeadJob[];
  generated_at: string;
};

export const useDurableJobs = () =>
  useQuery({ queryKey: ['durable-jobs'], queryFn: () => api.get<DurableJobMonitor>('/settings/durable-jobs') });

export function useSaveDurableJobSettings() {
  const qc = useQueryClient();
  return useMutation<DurableJobSettings & { loop_on: boolean }, ApiError,
    { settings: Omit<DurableJobSettings, 'version'>; reason: string; version: number }>({
    mutationFn: ({ settings, reason, version }) =>
      api.put('/settings/durable-jobs/settings', { version, body: { settings, reason, version } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['durable-jobs'] }); },
  });
}

export function useRequeueDurableDead() {
  const qc = useQueryClient();
  return useMutation<{ applied: boolean }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/settings/durable-jobs/dead/${id}/requeue`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['durable-jobs'] }); },
  });
}

export function useResetDurableCircuit() {
  const qc = useQueryClient();
  return useMutation<{ applied: boolean }, ApiError, { queue: string; kind: string; reason: string }>({
    mutationFn: ({ queue, kind, reason }) =>
      api.post('/settings/durable-jobs/circuits/reset', { body: { queue, kind, reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['durable-jobs'] }); },
  });
}
