import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError, setCsrfToken } from './client';
import type { ApprovalItem, BulkResult, CountedPage, Me, Notification, Page, Session, StaffCard, TaskDetail, TaskSummary, TransitionResult } from './types';

export const useSession = () =>
  useQuery({
    queryKey: ['session'],
    retry: false,
    staleTime: 60_000,
    queryFn: async (): Promise<Session> => {
      try {
        const s = await api.get<Session>('/auth/session');
        setCsrfToken(s.csrf_token);
        return s;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return { authenticated: false, csrf_token: '' };
        throw e;
      }
    },
  });

export const useMe = (enabled: boolean) => useQuery({ queryKey: ['me'], enabled, queryFn: () => api.get<Me>('/me') });

/** W8 (0.15.64): `q` (one word or a pasted list of Site IDs) and `filter` (the + Filter tree, tasks-board whitelist) on the server; the answer has the counts. */
export const useMyTasks = (bucket: 'late' | 'do_now' | 'waiting' | 'pool', f: { q?: string; filter?: string } = {}) =>
  useQuery({ queryKey: ['my-work', bucket, f.q ?? '', f.filter ?? ''], placeholderData: keepPreviousData,
    queryFn: () => api.get<CountedPage<TaskSummary>>('/me/tasks', { query: { bucket, limit: 200, ...(f.q?.trim() ? { q: f.q.trim() } : {}), ...(f.filter ? { filter: f.filter } : {}) } }) });

/** F2 (0.15.30): `colours` and `stale` filter the inbox on the server (sla_colour, stale); W8 (0.15.64): `filter` (the + Filter tree) too, and the answer has the counts. */
export const useApprovals = (tab: string, q: string, f: { colours?: string[]; stale?: boolean; filter?: string } = {}) =>
  useQuery({
    queryKey: ['approvals', tab, q, f.colours?.join(',') ?? '', f.stale ?? null, f.filter ?? ''], placeholderData: keepPreviousData,
    queryFn: () => api.get<CountedPage<ApprovalItem>>('/approvals', { query: { tab, q, limit: 200, ...(f.colours?.length ? { sla_colour: f.colours.join(',') } : {}), ...(f.stale ? { stale: 'true' } : {}), ...(f.filter ? { filter: f.filter } : {}) } }),
  });

export const useTask = (id: string | null) =>
  useQuery({ queryKey: ['task', id], enabled: !!id, queryFn: () => api.get<TaskDetail>(`/tasks/${id}`) });

export const useStaffCard = (employeeId: string, enabled: boolean) =>
  useQuery({ queryKey: ['staff', employeeId], enabled, staleTime: 300_000, queryFn: () => api.get<StaffCard>(`/staff-registry/${employeeId}`) });

export type StaffDirectoryFilters = { q?: string; team?: string; region?: string; status?: 'active' | 'inactive' | 'all'; limit?: number; cursor?: string };

/** REP2-F2 (0.15.9154): the employee directory — every signed-in employee, visibility applied by the database. */
export const useStaffDirectory = (f: StaffDirectoryFilters) =>
  useQuery({
    queryKey: ['staff-directory', f.q ?? '', f.team ?? '', f.region ?? '', f.status ?? 'active', f.limit ?? 50, f.cursor ?? ''],
    placeholderData: keepPreviousData,
    queryFn: () => api.get<Page<StaffCard>>('/staff-registry/directory', {
      query: { limit: f.limit ?? 50, ...(f.q?.trim() ? { q: f.q.trim() } : {}), ...(f.team ? { team: f.team } : {}),
        ...(f.region ? { region: f.region } : {}), ...(f.status && f.status !== 'active' ? { status: f.status } : {}),
        ...(f.cursor ? { cursor: f.cursor } : {}) },
    }),
  });

export const useNotifications = (enabled: boolean) =>
  useQuery({ queryKey: ['notifications'], enabled, queryFn: () => api.get<Page<Notification> & { unread_count: number }>('/notifications') });

/** Optimistic helper: drop ids from every cached approvals/do_now list, return a rollback. */
export function optimisticRemove(qc: QueryClient, ids: string[]) {
  const drop = new Set(ids);
  const snaps = [
    ...qc.getQueriesData<Page<ApprovalItem>>({ queryKey: ['approvals'] }),
    ...qc.getQueriesData<Page<TaskSummary>>({ queryKey: ['my-work'] }),
  ];
  for (const [key, data] of snaps) {
    if (!data) continue;
    const items = (data.items as Array<ApprovalItem | TaskSummary>).filter((i) => !drop.has('task' in i ? i.task.id : i.id));
    qc.setQueryData(key, { ...data, items });
  }
  return () => snaps.forEach(([key, data]) => qc.setQueryData(key, data));
}

const settle = (qc: QueryClient) => {
  for (const k of ['approvals', 'my-work', 'task', 'notifications']) void qc.invalidateQueries({ queryKey: [k] });
};

export type DecideArgs = { item: ApprovalItem; op: 'review' | 'approve' | 'reject'; note?: string };

export function useDecide() {
  const qc = useQueryClient();
  return useMutation<TransitionResult, ApiError, DecideArgs, { rollback: () => void }>({
    mutationFn: ({ item, op, note }) => api.post(`/tasks/${item.task.id}/${op}`, { version: item.task.version, body: { note } }),
    onMutate: async ({ item }) => {
      await qc.cancelQueries({ queryKey: ['approvals'] });
      await qc.cancelQueries({ queryKey: ['my-work'] });
      return { rollback: optimisticRemove(qc, [item.task.id]) };
    },
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSettled: () => settle(qc),
  });
}

export function useBulk() {
  const qc = useQueryClient();
  return useMutation<BulkResult, ApiError, { action: 'pass' | 'approve'; items: ApprovalItem[] }, { rollback: () => void }>({
    mutationFn: ({ action, items }) =>
      api.post('/approvals/bulk', { idempotencyKey: crypto.randomUUID(), body: { action, items: items.map((i) => ({ id: i.task.id, version: i.task.version })) } }),
    onMutate: async ({ items }) => {
      await qc.cancelQueries({ queryKey: ['approvals'] });
      return { rollback: optimisticRemove(qc, items.map((i) => i.task.id)) };
    },
    onError: (_e, _v, ctx) => ctx?.rollback(),
    onSettled: () => settle(qc),
  });
}

export const useLogout = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => api.post<void>('/auth/logout'), onSuccess: () => { qc.clear(); } });
};
