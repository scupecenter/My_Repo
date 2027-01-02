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

/** Durable job engine (99981/99982): monitor, full settings, dead letter and circuits from Logs > Job runs. */
type DurableCircuitSettings = {
  enabled: boolean; failure_threshold: number; open_seconds: number;
  half_open_probes: number; success_threshold: number; alert: boolean;
};
export type DurableJobSettings = {
  enabled: boolean; concurrency: number; poll_ms: number; lease_seconds: number;
  retention_days: number; default_max_attempts: number;
  backoff_base_seconds: number; backoff_cap_seconds: number;
  circuit: DurableCircuitSettings; version: number;
};
type DurableJobStat = { queue: string; status: string; count: number; oldest_due_at: string | null };
type DurableCircuit = {
  queue: string; kind: string; state: 'closed' | 'open' | 'half_open' | 'disabled';
  consecutive_failures: number; half_open_successes: number;
  opened_at: string | null; last_error: string | null; updated_at: string;
};
type DurableDeadJob = {
  id: string; queue: string; kind: string; attempts: number; max_attempts: number;
  last_error: string | null; created_at: string; dead_at: string;
};
type DurableJobMonitor = {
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

/** 99984: the four fail-closed loops — prerequisites, activation test, guarded activation. */
type LoopActivationCheck = { key: string; ok: boolean };
type LoopActivationItem = {
  code: string; label_en: string; label_ar: string; cadence: string; is_active: boolean;
  checks: LoopActivationCheck[]; missing: string[];
  last_test: { ok: boolean; tested_at: string; tested_by_name: string | null } | null;
  can_activate: boolean;
};
type LoopActivationDoor = { version: number; can_edit: boolean; items: LoopActivationItem[]; tested?: { code: string; ok: boolean } };

export const useLoopActivation = () =>
  useQuery({ queryKey: ['loop-activation'], queryFn: () => api.get<LoopActivationDoor>('/settings/loop-activation') });

export function useTestLoopActivation() {
  const qc = useQueryClient();
  return useMutation<LoopActivationDoor, ApiError, { code: string; reason: string }>({
    mutationFn: ({ code, reason }) => api.post<LoopActivationDoor>(`/settings/loop-activation/${code}/tests`, { body: { reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['loop-activation'] }); },
  });
}

export function useSetLoopActivation() {
  const qc = useQueryClient();
  return useMutation<LoopActivationDoor, ApiError, { code: string; version: number; is_active: boolean; reason: string }>({
    mutationFn: ({ code, version, is_active, reason }) => api.put<LoopActivationDoor>(`/settings/loop-activation/${code}`, { version, body: { is_active, reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['loop-activation'] });
      void qc.invalidateQueries({ queryKey: ['job-registry'] });
    },
  });
}

/** Point 26: the background-job monitor and its operator controls. */
interface JobMonitorControls {
  automation_enabled: boolean; concurrency: number; retry_base_minutes: number;
  retry_max_attempts: number; retention_days: number; version: number; updated_at: string;
}
interface JobMonitor {
  controls: JobMonitorControls;
  counts_24h: { running: number; ok: number; failed: number; skipped: number };
  running_now: { name: string; started_at: string; host: string | null }[];
  oldest_running_at: string | null;
  codes: { name: string; last_started_at: string; last_outcome: string; failures_7d: number; runs_7d: number; is_active: boolean }[];
  loops: { code: string; is_active: boolean; last_started_at: string | null; last_outcome: string | null; failures_7d: number }[];
  retry_preview: { attempt: number; delay_minutes: number }[];
  summary: { total: number; health: string; failureRate: number; deadLetters: number;
    byState: Record<string, number> };
  circuits: { code: string; state: string }[];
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
