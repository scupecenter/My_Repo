import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Migration 0565: locks of the Warehouse (item, movement) and the Daily Plan (plan, row), on the model of the register locks (0103). */
export type EntityLockKind = 'wh_item' | 'wh_movement' | 'daily_plan' | 'daily_plan_row';
export type EntityColumnKind = 'wh_item' | 'wh_movement' | 'daily_plan_row';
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

/** Migration 10200: the record locks and the PMO locks. These are the kind strings L4-1 extends the lock store with. */
export type RecordLockKind = 'site' | 'company' | 'task' | 'snag' | 'document' | 'project' | 'baseline' | 'gate' | 'benefit' | 'contract' | 'risk';
export const RECORD_LOCK_KINDS: RecordLockKind[] = ['site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'];
export const PMO_LOCK_KINDS: RecordLockKind[] = ['project', 'baseline', 'gate', 'benefit', 'contract', 'risk'];
export type RecordLock = { id: string; kind: RecordLockKind; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };
export type UnlockRequest = { id: string; kind: RecordLockKind; target_id: string; reason: string; requested_at: string; requested_by: string | null; status: 'pending' | 'approved' | 'denied'; decided_by: string | null; decided_at: string | null; decision_reason: string | null; label: string | null };

/** The open lock of one record, if any. The database is the authority on the lock right; this hook only reads. */
export function useRecordLock(kind: RecordLockKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['entity-locks', kind, id], enabled,
    queryFn: () => api.get<{ records: RecordLock[]; columns: EntityColumnLock[] }>('/entity-locks', { query: { kind } }),
    select: (d) => (d.records ?? []).find((l) => l.target_id === id) ?? null,
  });
}

export function useSetRecordLock(kind: RecordLockKind) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; locked: boolean; reason: string }>({
    mutationFn: ({ id, locked, reason }) => (locked
      ? api.post(`/entity-locks/${kind}/${id}`, { body: { reason } })
      : api.del(`/entity-locks/${kind}/${id}`, { body: { reason } })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}

export function useUnlockRequests(status?: 'pending' | 'approved' | 'denied') {
  return useQuery({
    queryKey: ['entity-locks', 'unlock-requests', status ?? ''],
    queryFn: () => api.get<UnlockRequest[]>('/entity-locks/unlock-requests', { query: status ? { status } : {} }),
  });
}

/** Migration 10200: every open lock, for the central list (one store, one unified list). The kind is a plain string: the list mixes the Warehouse kinds and the record kinds. */
export type OpenLock = { id: string; kind: string; target_id: string; reason: string; locked_at: string; locked_by: string | null; label: string | null };
export function useAllEntityLocks() {
  return useQuery({
    queryKey: ['entity-locks', 'all'],
    queryFn: () => api.get<{ records: OpenLock[]; columns: EntityColumnLock[] }>('/entity-locks'),
  });
}

export function useRequestUnlock() {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { kind: RecordLockKind; id: string; reason: string }>({
    mutationFn: (v) => api.post('/entity-locks/unlock-requests', { body: v }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks', 'unlock-requests'] }); },
  });
}

export function useDecideUnlock() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; approve: boolean; reason: string }>({
    mutationFn: ({ id, ...rest }) => api.post(`/entity-locks/unlock-requests/${id}/decide`, { body: rest }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
}
