import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10441 (migration 10441, C4-2): lock lifecycle and modes. */
export type LifecycleKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row' | 'register_record' | 'site' | 'company' | 'task' | 'snag' | 'document' | 'project' | 'baseline' | 'gate' | 'benefit' | 'contract' | 'risk';
export type AutoLockRule = { kind: LifecycleKind; state: string; reason: string; enabled: boolean };
export type LifecycleSettings = { auto_lock_on: AutoLockRule[]; warn_mode: Record<string, 'block' | 'warn'>; default_expiry_days: number | null; stale_review_days: number; gate_lock_expiry: boolean; version: number };
export type LockCheck = { decision: 'ok' | 'warn' | 'block'; mode: 'block' | 'warn'; reason?: string };
export type LockSchedule = { schedule_id: string; kind: string; id: string; starts_at: string; ends_at: string | null; status: string };

export function useLockLifecycleSettings() {
  return useQuery({
    queryKey: ['lock-lifecycle-settings'],
    queryFn: () => api.get<LifecycleSettings>('/lock-lifecycle/settings'),
  });
}

export function useSaveLockLifecycleSettings() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { settings: Omit<LifecycleSettings, 'version'> & { reason: string }; version: number }>({
    mutationFn: ({ settings, version }) => api.put('/lock-lifecycle/settings', { body: settings, headers: { 'If-Match': `"${version}"` } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['lock-lifecycle-settings'] }); },
  });
}

/** ok | warn | block for a write on a locked target. A delete is always a block. */
export function useLockCheck(kind: LifecycleKind, id: string, body: { fields?: string[]; is_delete?: boolean }, enabled = true) {
  return useQuery({
    queryKey: ['lock-check', kind, id, body.is_delete === true],
    enabled,
    queryFn: () => api.post<LockCheck>(`/lock-lifecycle/check/${kind}/${id}`, { body }),
  });
}

export function useLockWarnOverride(kind: LifecycleKind, id: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { reason: string }>({
    mutationFn: ({ reason }) => api.post(`/lock-lifecycle/override/${kind}/${id}`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['lock-check'] }); },
  });
}

export function useScheduleLock(kind: LifecycleKind, id: string) {
  const qc = useQueryClient();
  return useMutation<LockSchedule, ApiError, { reason: string; starts_at: string; ends_at?: string | null; expiry_rule?: 'next_gate' | null; gate_project_id?: string | null; gate_id?: string | null; mode?: 'block' | 'warn'; confirm_no_expiry?: boolean }>({
    mutationFn: (body) => api.post<LockSchedule>(`/lock-lifecycle/schedule/${kind}/${id}`, { body: { locked: true, ...body } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}
