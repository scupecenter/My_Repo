import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { TimeEntry, TimeTrackingSettings } from './types';

/** 0.15.830 (migration 0830, N-056): the caller's own time entries and the time tracking settings. */
export const useTimeSettings = () => useQuery({ queryKey: ['time-settings'], queryFn: () => api.get<TimeTrackingSettings>('/settings/time-tracking'), staleTime: 60_000 });
export const useSetTimeSettings = () => {
  const qc = useQueryClient();
  return useMutation<TimeTrackingSettings, ApiError, { version: number; enabled: boolean; edit_days: number; max_day_minutes: number; reason: string }>({
    mutationFn: ({ version, ...body }) => api.put('/settings/time-tracking', { version, body }), onSettled: () => void qc.invalidateQueries({ queryKey: ['time-settings'] }),
  });
};
export const useTimeEntries = (from: string, to: string, enabled = true) =>
  useQuery({ queryKey: ['time-entries', from, to], enabled, queryFn: () => api.get<{ items: TimeEntry[] }>('/time-entries', { query: { from, to } }).then((r) => r.items) });

const useTimeMutation = <V,>(fn: (v: V) => Promise<TimeEntry>) => {
  const qc = useQueryClient();
  return useMutation<TimeEntry, ApiError, V>({ mutationFn: fn, onSettled: () => void qc.invalidateQueries({ queryKey: ['time-entries'] }) });
};
export const useStartTimer = () => useTimeMutation((b: { task_id: string; work_date: string; note?: string }) => api.post('/time-entries/start', { body: b }));
export const useStopTimer = () => useTimeMutation((b: { note?: string }) => api.post('/time-entries/stop', { body: b }));
export const useAddTime = () => useTimeMutation((b: { task_id: string; work_date: string; minutes: number; note?: string }) => api.post('/time-entries', { body: b }));
export const useUpdateTime = () => useTimeMutation((b: { id: string; minutes: number; note?: string }) => api.patch(`/time-entries/${b.id}`, { body: { minutes: b.minutes, note: b.note ?? '' } }));
export const useVoidTime = () => useTimeMutation((id: string) => api.post(`/time-entries/${id}/void`, { body: {} }));
