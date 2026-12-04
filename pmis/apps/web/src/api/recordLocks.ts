import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** FR-6 step 3 (migration 1116, contract 0.15.1116): locks on records of the catalogue kinds. A draft: the switch is off by default. */
export interface RecordLocksSetting { enabled: boolean; excluded_kinds: string[]; kinds: string[]; version: number; updated_at: string | null; updated_by: { id: string; display_name: string } | null }
export interface RecordLockState { locked: boolean; reason?: string; locked_at?: string; locked_by?: string | null; enabled: boolean }

export const useRecordLocksSetting = () => useQuery({ queryKey: ['record-locks-setting'], retry: false, queryFn: () => api.get<RecordLocksSetting>('/settings/record-locks') });
export const useSetRecordLocks = () => {
  const qc = useQueryClient();
  return useMutation<RecordLocksSetting, ApiError, { version: number; reason: string; enabled: boolean; excluded_kinds: string[] }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/record-locks', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-locks-setting'] }); void qc.invalidateQueries({ queryKey: ['record-lock'] }); },
  });
};
export const useRecordLock = (kind: string, id: string) =>
  useQuery({ queryKey: ['record-lock', kind, id], retry: false, queryFn: () => api.get<RecordLockState>(`/entities/${kind}/${id}/lock`) });
export const useSetRecordLock = (kind: string, id: string) => {
  const qc = useQueryClient();
  return useMutation<RecordLockState, ApiError, { locked: boolean; reason: string }>({
    mutationFn: (body) => api.put(`/entities/${kind}/${id}/lock`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-lock', kind, id] }); void qc.invalidateQueries({ queryKey: ['entity-activity'] }); },
  });
};

/** Column locks (migration 1117, contract 0.15.1117): the open locks and the lockable columns of each kind. Same switch as the record locks. */
export interface RecordColumnLocks { locks: { kind: string; column: string; reason: string; locked_at?: string; locked_by?: string | null }[]; columns: Record<string, string[]> }
export const useRecordColumnLocks = () => useQuery({ queryKey: ['record-column-locks'], retry: false, queryFn: () => api.get<RecordColumnLocks>('/settings/record-locks/columns') });
export const useSetRecordColumnLock = () => {
  const qc = useQueryClient();
  return useMutation<RecordColumnLocks, ApiError, { kind: string; column: string; locked: boolean; reason: string }>({
    mutationFn: (body) => api.put('/settings/record-locks/columns', { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['record-column-locks'] }); },
  });
};
