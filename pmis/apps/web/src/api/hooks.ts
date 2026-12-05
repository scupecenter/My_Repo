import { useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, ApiError, setCsrfToken } from './client';
import { useCursorList } from './cursorList';
import type { ApprovalItem, BulkResult, CountedPage, ListCounts, Me, Notification, Page, PastedSearchResult, Session, StaffCard, TaskDetail, TaskSummary, TransitionResult } from './types';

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

/** The screens read a counted list as one { items, counts, search } object; the pages underneath drive the Load more control. */
type CountedData<T> = { items: T[]; counts?: ListCounts; search?: PastedSearchResult };
type CountedList<T> = Omit<ReturnType<typeof useCursorList<T, CountedPage<T>>>, 'data'> & { data?: CountedData<T> };

const counted = <T,>(l: ReturnType<typeof useCursorList<T, CountedPage<T>>>): CountedList<T> => {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- one wrapper, always called
  const data = useMemo<CountedData<T> | undefined>(() => (l.data ? { items: l.data, counts: l.last?.counts, search: l.last?.search } : undefined), [l.data, l.last]);
  return { ...l, data };
};

/** W8 (0.15.64): `q` (one word or a pasted list of Site IDs) and `filter` (the + Filter tree, tasks-board whitelist) on the server; the answer has the counts. Read in pages of 200 (keyset cursor). */
export const useMyTasks = (bucket: 'late' | 'do_now' | 'waiting', f: { q?: string; filter?: string } = {}) =>
  counted(useCursorList<TaskSummary, CountedPage<TaskSummary>>(['my-work', bucket, f.q ?? '', f.filter ?? ''], '/me/tasks',
    { bucket, ...(f.q?.trim() ? { q: f.q.trim() } : {}), ...(f.filter ? { filter: f.filter } : {}) }, { keepPrevious: true }));

/** F2 (0.15.30): `colours` and `stale` filter the inbox on the server (sla_colour, stale); W8 (0.15.64): `filter` (the + Filter tree) too, and the answer has the counts. Read in pages of 200 (keyset cursor). */
export const useApprovals = (tab: string, q: string, f: { colours?: string[]; stale?: boolean; filter?: string } = {}) =>
  counted(useCursorList<ApprovalItem, CountedPage<ApprovalItem>>(['approvals', tab, q, f.colours?.join(',') ?? '', f.stale ?? null, f.filter ?? ''], '/approvals',
    { tab, q, ...(f.colours?.length ? { sla_colour: f.colours.join(',') } : {}), ...(f.stale ? { stale: 'true' } : {}), ...(f.filter ? { filter: f.filter } : {}) }, { keepPrevious: true }));

export const useTask = (id: string | null) =>
  useQuery({ queryKey: ['task', id], enabled: !!id, queryFn: () => api.get<TaskDetail>(`/tasks/${id}`) });

export const useStaffCard = (employeeId: string, enabled: boolean) =>
  useQuery({ queryKey: ['staff', employeeId], enabled, staleTime: 300_000, queryFn: () => api.get<StaffCard>(`/staff-registry/${employeeId}`) });

export const useNotifications = (enabled: boolean) =>
  useQuery({ queryKey: ['notifications'], enabled, queryFn: () => api.get<Page<Notification> & { unread_count: number }>('/notifications') });

/** Optimistic helper: drop ids from every cached approvals/my-work list, paged (InfiniteData) or not, return a rollback. The counts refresh when the settle invalidates. */
export function optimisticRemove(qc: QueryClient, ids: string[]) {
  const drop = new Set(ids);
  type AnyPage = Page<ApprovalItem> | Page<TaskSummary>;
  const snaps = [
    ...qc.getQueriesData<AnyPage | InfiniteData<AnyPage>>({ queryKey: ['approvals'] }),
    ...qc.getQueriesData<AnyPage | InfiniteData<AnyPage>>({ queryKey: ['my-work'] }),
  ];
  const cut = (items: Array<ApprovalItem | TaskSummary>) => items.filter((i) => !drop.has('task' in i ? i.task.id : i.id));
  for (const [key, data] of snaps) {
    if (!data) continue;
    if ('pages' in data) qc.setQueryData(key, { ...data, pages: data.pages.map((p) => ({ ...p, items: cut(p.items as Array<ApprovalItem | TaskSummary>) })) });
    else qc.setQueryData(key, { ...data, items: cut(data.items as Array<ApprovalItem | TaskSummary>) });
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
