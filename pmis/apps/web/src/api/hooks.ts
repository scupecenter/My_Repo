import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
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
  useInfiniteQuery({ queryKey: ['my-work', bucket, f.q ?? '', f.filter ?? ''], placeholderData: keepPreviousData, initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<CountedPage<TaskSummary>>('/me/tasks', { query: { bucket, limit: 200, cursor: pageParam || undefined, ...(f.q?.trim() ? { q: f.q.trim() } : {}), ...(f.filter ? { filter: f.filter } : {}) } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
    /** The pages read as one list (a bucket longer than 200 is no longer cut; Show more fetches the next page). */
    select: (d) => ({ ...d.pages[0], items: d.pages.flatMap((pg) => pg.items) }) });

/** F2 (0.15.30): `colours` and `stale` filter the inbox on the server (sla_colour, stale); W8 (0.15.64): `filter` (the + Filter tree) too, and the answer has the counts. */
export const useApprovals = (tab: string, q: string, f: { colours?: string[]; stale?: boolean; filter?: string } = {}) =>
  useInfiniteQuery({
    queryKey: ['approvals', tab, q, f.colours?.join(',') ?? '', f.stale ?? null, f.filter ?? ''], placeholderData: keepPreviousData, initialPageParam: '',
    queryFn: ({ pageParam }) => api.get<CountedPage<ApprovalItem>>('/approvals', { query: { tab, q, limit: 200, cursor: pageParam || undefined, ...(f.colours?.length ? { sla_colour: f.colours.join(',') } : {}), ...(f.stale ? { stale: 'true' } : {}), ...(f.filter ? { filter: f.filter } : {}) } }),
    getNextPageParam: (last) => last.page.next_cursor ?? undefined,
    /** The pages read as one list (a longer inbox is no longer cut at 200; Show more fetches the next page). */
    select: (d) => ({ ...d.pages[0], items: d.pages.flatMap((pg) => pg.items) }),
  });

export const useTask = (id: string | null) =>
  useQuery({ queryKey: ['task', id], enabled: !!id, queryFn: () => api.get<TaskDetail>(`/tasks/${id}`) });

export const useStaffCard = (employeeId: string, enabled: boolean) =>
  useQuery({ queryKey: ['staff', employeeId], enabled, staleTime: 300_000, queryFn: () => api.get<StaffCard>(`/staff-registry/${employeeId}`) });

export const useNotifications = (enabled: boolean) =>
  useQuery({ queryKey: ['notifications'], enabled, queryFn: () => api.get<Page<Notification> & { unread_count: number }>('/notifications') });

/** Optimistic helper: drop ids from every cached approvals/do_now list, return a rollback. */
export function optimisticRemove(qc: QueryClient, ids: string[]) {
  const drop = new Set(ids);
  const work = qc.getQueriesData<InfiniteData<Page<TaskSummary>>>({ queryKey: ['my-work'] });
  const inbox = qc.getQueriesData<InfiniteData<Page<ApprovalItem>>>({ queryKey: ['approvals'] });
  for (const [key, data] of work) {
    if (data) qc.setQueryData(key, { ...data, pages: data.pages.map((pg) => ({ ...pg, items: pg.items.filter((i) => !drop.has(i.id)) })) });
  }
  for (const [key, data] of inbox) {
    if (data) qc.setQueryData(key, { ...data, pages: data.pages.map((pg) => ({ ...pg, items: pg.items.filter((i) => !drop.has(i.task.id)) })) });
  }
  return () => { [...work, ...inbox].forEach(([key, data]) => qc.setQueryData(key, data)); };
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
