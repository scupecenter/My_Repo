import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10460 (migration 10460, C4-4): exceptions to a record lock, and the documented copy behaviour. */
export type ExceptionKind = 'site' | 'company' | 'task' | 'snag' | 'document' | 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row' | 'register_record';
export type LockException = { id: string; subject_kind: 'person' | 'role'; subject_id: string; subject_name: string | null; fields: string[]; reason: string; created_at: string; created_by: string | null };
export type CopyLockState = { kind: string; source_id: string; source_locked: boolean; copy_locked: false; copied_lock: false };
export type ExceptionFields = { locked: boolean; excepted: boolean; fields: string[] | 'all' };
export type ExceptionSetting = { kind: ExceptionKind; enabled: boolean };

export function useLockExceptions(kind: ExceptionKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['lock-exceptions', kind, id], enabled,
    queryFn: () => api.get<LockException[]>(`/lock-exceptions/${kind}/${id}`).then((r) => (Array.isArray(r) ? r : [])),
  });
}

export function useLockExceptionFields(kind: ExceptionKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['lock-exception-fields', kind, id], enabled,
    queryFn: () => api.get<ExceptionFields>(`/lock-exceptions/fields/${kind}/${id}`),
  });
}

/** What a copy of this record carries: never a lock. A copy dialog reads this before it copies. */
export function useCopyLockState(kind: ExceptionKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['copy-lock-state', kind, id], enabled,
    queryFn: () => api.get<CopyLockState>(`/lock-exceptions/copy/${kind}/${id}`),
  });
}

export function useSetLockException(kind: ExceptionKind, id: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { subject_kind: 'person' | 'role'; subject_id: string; fields: string[]; reason: string; locked: boolean }>({
    mutationFn: ({ locked, ...body }) => (locked
      ? api.post(`/lock-exceptions/${kind}/${id}`, { body })
      : api.del(`/lock-exceptions/${kind}/${id}`, { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['lock-exceptions'] }); void qc.invalidateQueries({ queryKey: ['lock-exception-fields'] }); },
  });
}

export function useLockExceptionSettings() {
  return useQuery({
    queryKey: ['lock-exception-settings'],
    queryFn: () => api.get<{ settings: ExceptionSetting[]; version: number }>('/lock-exceptions/settings'),
  });
}

export function useSaveLockExceptionSettings() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { settings: ExceptionSetting[]; reason: string; version: number }>({
    mutationFn: ({ settings, reason, version }) => api.put('/lock-exceptions/settings', { body: { settings, reason }, headers: { 'If-Match': `"${version}"` } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['lock-exception-settings'] }); },
  });
}
