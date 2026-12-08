import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** 0.15.4252 (FT-17): two-way calendar sync with Google and Outlook. A person connects their own calendar in Profile. The provider app is set in the server environment. */
export type CalProvider = 'google' | 'outlook';
export interface CalendarConnection {
  id: string;
  provider: CalProvider;
  calendar_id: string;
  display_name: string;
  enabled: boolean;
  last_sync_at: string | null;
  last_error: string | null;
  created_at: string;
}
export interface CalendarSyncResult { pushed: number; pulled: number; conflicts: number; error: string | null }

const MINE = ['myCalendarSync'];

export const useMyCalendarSync = () => useQuery({ queryKey: MINE, queryFn: () => api.get<{ items: CalendarConnection[] }>('/me/calendar-sync') });
/** The provider's own consent page address; the browser is sent there. 409 `calendar_not_configured` when the server has no client for the provider. */
export const useStartCalendarSync = () => useMutation<{ url: string; provider: CalProvider }, ApiError, CalProvider>({ mutationFn: (p) => api.post(`/me/calendar-sync/auth/${p}`, { body: {} }) });
export function useSyncCalendarNow() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncResult, ApiError, string>({
    mutationFn: (id) => api.post(`/me/calendar-sync/${id}/sync`, { body: {} }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
export function useDisconnectCalendarSync() {
  const qc = useQueryClient();
  return useMutation<{ items: CalendarConnection[] }, ApiError, string>({
    mutationFn: (id) => api.del(`/me/calendar-sync/${id}`) as Promise<{ items: CalendarConnection[] }>,
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
