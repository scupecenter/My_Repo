import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 0565: locks of the Warehouse (item, movement) and the Daily Plan (plan, row), on the model of the register locks (0103). */
export type EntityLockKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row';
export type EntityColumnKind = 'wh_item' | 'wh_movement' | 'daily_plan_row';
type EntityLock = { id: string; kind: EntityLockKind; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };
type EntityColumnLock = { id: string; kind: EntityColumnKind; field: string; reason: string; locked_at: string; locked_by: string | null };
/** Migration 0565: locks of the Warehouse (item, movement) and the Daily Plan (plan, row); migration 1470 (ENG-10) adds site and document, off by default in Settings, on the model of the register locks (0103). */
export type EntityLockKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row' | 'site' | 'document';
export type EntityColumnKind = 'wh_item' | 'wh_movement' | 'daily_plan_row' | 'site';
export type EntityLock = { id: string; kind: EntityLockKind; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };
export type EntityColumnLock = { id: string; kind: EntityColumnKind; field: string; reason: string; locked_at: string; locked_by: string | null };

export function useEntityLocks(kind: EntityLockKind, enabled = true) {
  return useQuery({
    queryKey: ['entity-locks', kind], enabled,
    queryFn: () => api.get<{ enabled?: { site: boolean; document: boolean }; records: EntityLock[]; columns: EntityColumnLock[] }>('/entity-locks', { query: { kind } }),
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

/** Site and document locks show only while switched on in Settings (migration 1470); the other kinds always show. */
export function useEntityLockKindOn(kind: EntityLockKind): boolean {
  const q = useEntityLocks(kind);
  if (kind !== 'site' && kind !== 'document') return true;
  return q.data?.enabled?.[kind] === true;
}

export type LockOverviewItem = { source: 'register' | 'entity' | 'workflow'; scope: 'record' | 'column' | 'site_open'; kind: string; target_id?: string | null; field?: string | null; label?: string | null; reason: string; at: string; by?: string | null };

/** Item 22 (0.15.1490): every open lock of the three systems in one list. System Admin only. */
export const useLocksOverview = () => useQuery({ queryKey: ['entity-locks', 'overview'], queryFn: () => api.get<{ items: LockOverviewItem[] }>('/entity-locks/overview') });
