import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.10462 (migration 10462, C4-6): structural locks — list/view structure and program/portfolio freeze. */
export type ViewKind = 'saved_view' | 'register_view' | 'list';
export type ProgramKind = 'program' | 'portfolio';
export type ViewLock = { id: string; kind: ViewKind; key: string; scope: { columns: boolean; order: boolean; filters: boolean }; reason: string; locked_at: string; locked_by: string | null };
export type ProgramLockState = { locked: boolean; reason?: string | null; locked_by?: string | null; locked_at?: string | null; cascade: boolean };

export function useViewLocks(kind?: ViewKind) {
  return useQuery({
    queryKey: ['view-locks', kind ?? ''],
    queryFn: () => api.get<ViewLock[]>('/structural-locks/views', { query: kind ? { kind } : {} }).then((r) => (Array.isArray(r) ? r : [])),
  });
}

export function useSetViewLock(kind: ViewKind, key: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { locked: boolean; reason: string; scope?: { columns?: boolean; order?: boolean; filters?: boolean } }>({
    mutationFn: ({ locked, ...body }) => (locked
      ? api.post(`/structural-locks/views/${kind}/${encodeURIComponent(key)}`, { body })
      : api.del(`/structural-locks/views/${kind}/${encodeURIComponent(key)}`, { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['view-locks'] }); },
  });
}

export function useProgramLockState(kind: ProgramKind, id: string, enabled = true) {
  return useQuery({
    queryKey: ['program-lock', kind, id], enabled,
    queryFn: () => api.get<ProgramLockState>(`/structural-locks/programs/${kind}/${id}`),
  });
}

export function useSetProgramLock(kind: ProgramKind, id: string) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { locked: boolean; reason: string }>({
    mutationFn: ({ locked, ...body }) => (locked
      ? api.post(`/structural-locks/programs/${kind}/${id}`, { body })
      : api.del(`/structural-locks/programs/${kind}/${id}`, { body })),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['program-lock'] }); },
  });
}
