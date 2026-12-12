import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** C5-12 (0.15.10550 / 0.15.10551): the caller's My Day pins and box order. */
type S = components['schemas'];
export type MyDayPinKind = S['MyDayPin']['kind'];
export type MyDayBoxKey = S['MyDayBoxKey'];
export type MyDayPin = S['MyDayPin'];
export type MyDayPins = S['MyDayPins'];
export type MyDayPrefs = S['MyDayPrefs'];
export type MyDayPinPost = S['MyDayPinPost'];

export const useMyDayPins = (enabled = true) =>
  useQuery({ queryKey: ['my-day-pins'], enabled, staleTime: 30_000, retry: false, queryFn: () => api.get<MyDayPins>('/me/day/pins') });

export const useMyDayPrefs = (enabled = true) =>
  useQuery({ queryKey: ['my-day-prefs'], enabled, staleTime: 300_000, retry: false, queryFn: () => api.get<MyDayPrefs>('/me/day/prefs') });

/** POST /me/day/pins (add | remove | reorder); answers the full pin list. */
export function useMyDayPinOp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MyDayPinPost) => api.post<MyDayPins>('/me/day/pins', { body }),
    onSuccess: (r) => qc.setQueryData(['my-day-pins'], r),
  });
}

/** PUT /me/day/prefs ([] = the default order); answers the saved order. */
export function useSaveMyDayPrefs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { box_order: MyDayBoxKey[] }) => api.put<MyDayPrefs>('/me/day/prefs', { body }),
    onSuccess: (r) => qc.setQueryData(['my-day-prefs'], r),
  });
}

/** Is this item pinned? (The toggle reads the pin list, never its own call.) */
export function useIsPinned(kind: MyDayPinKind, refId: string): boolean {
  const q = useMyDayPins();
  return (q.data?.pins ?? []).some((p) => p.kind === kind && p.ref_id === refId);
}
