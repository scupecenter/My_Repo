import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 0565: locks of the Warehouse (item, movement) and the Daily Plan (plan, row), on the model of the register locks (0103). */
export type EntityLockKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row';
export type EntityColumnKind = 'wh_item' | 'wh_movement' | 'daily_plan_row' | 'site' | 'company' | 'task' | 'snag' | 'document';
/** Contract 0.15.10440 (migration 10440, C4-1): the five record kinds whose columns can be locked. */
export type RecordColumnKind = 'site' | 'company' | 'task' | 'snag' | 'document';
export type LockState = { kind: string; id: string; locked: boolean; lock: EntityLock | null; columns: EntityColumnLock[] };
export type ColumnLockSetting = { kind: RecordColumnKind; enabled: boolean };
export type EntityLock = { id: string; kind: EntityLockKind; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };
export type EntityColumnLock = { id: string; kind: EntityColumnKind; field: string; reason: string; locked_at: string; locked_by: string | null };

export function useEntityLocks(kind: EntityLockKind, enabled = true) {
  return useQuery({
    queryKey: ['entity-locks', kind], enabled,
    queryFn: () => api.get<{ records: EntityLock[]; columns: EntityColumnLock[] }>('/entity-locks', { query: { kind } }),
  });
}

export function useSetEntityLock(kind: EntityLockKind) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; locked: boolean; reason: string }>({
    mutationFn: ({ id, locked, reason }) => (locked
      ? api.post(`/entity-locks/${kind}/${id}`, { body: { reason } })
      : api.del(`/entity-locks/${kind}/${id}`, { body: { reason } })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}

export function useSetEntityColumnLock(kind: EntityColumnKind) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { field: string; locked: boolean; reason: string }>({
    mutationFn: ({ field, locked, reason }) => (locked
      ? api.post(`/entity-locks/columns/${kind}/${field}`, { body: { reason } })
      : api.del(`/entity-locks/columns/${kind}/${field}`, { body: { reason } })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}

/** The lock state of one record: its record lock plus its open column locks (contract 0.15.10440). */
export function useLockState(kind: EntityLockKind | RecordColumnKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['entity-lock-state', kind, id], enabled,
    queryFn: () => api.get<LockState>(`/entity-locks/${kind}/${id}/lock`),
  });
}

export function useColumnLockSettings() {
  return useQuery({
    queryKey: ['column-lock-settings'],
    queryFn: () => api.get<{ enabled_by_kind: Record<string, boolean>; version: number; kinds: string[] }>('/entity-locks/columns/settings'),
  });
}

export function useSaveColumnLockSettings() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { settings: ColumnLockSetting[]; reason: string; version: number }>({
    mutationFn: ({ settings, reason, version }) => api.put('/entity-locks/columns/settings', { body: { settings, reason }, headers: { 'If-Match': `"${version}"` } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['column-lock-settings'] }); void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}
