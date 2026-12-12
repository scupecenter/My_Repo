import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10442 (migration 10442, C4-3): lock management — bulk, stats, stale, export. */
export type BulkKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row' | 'register_record' | 'site' | 'company' | 'task' | 'snag' | 'document' | 'project' | 'baseline' | 'gate' | 'benefit' | 'contract' | 'risk';
export type BulkResult = { bulk_action_id: string; applied: { id: string; locked: boolean }[]; failed: { id: string; error: string }[] };
export type LockStats = { total_open: number; column_locks_open: number; by_kind: { kind: string; count: number }[]; oldest: { kind: string; id: string; reason: string; locked_at: string; locked_by: string | null } | null; top_lockers: { locked_by: string | null; count: number }[] };
export type StaleLock = { kind: string; id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };

export function useLockStats() {
  return useQuery({
    queryKey: ['lock-stats'],
    queryFn: () => api.get<LockStats>('/lock-management/stats'),
  });
}

export function useStaleLocks(days?: number) {
  return useQuery({
    queryKey: ['stale-locks', days ?? null],
    queryFn: () => api.get<{ days: number; stale: StaleLock[] }>('/lock-management/stale', { query: days === undefined ? {} : { days: String(days) } }),
  });
}

export function useLockBulkSettings() {
  return useQuery({
    queryKey: ['lock-bulk-settings'],
    queryFn: () => api.get<{ max_records: number; stale_review_days: number; version: number }>('/lock-management/settings'),
  });
}

export function useBulkLock() {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { kind: BulkKind; targets: string[]; reason: string; locked: boolean }>({
    mutationFn: ({ locked, ...body }) => api.post<BulkResult>(locked ? '/lock-management/bulk-lock' : '/lock-management/bulk-unlock', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['lock-stats'] }); void qc.invalidateQueries({ queryKey: ['stale-locks'] }); void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}
