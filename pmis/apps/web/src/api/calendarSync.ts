import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import {
  CALENDAR_SYNC_ENDPOINTS, buildCalendarConnectRequest, buildCalendarDisconnectRequest,
  buildCalendarEventsRequest, buildCalendarSyncRequest, type CalendarSyncState,
} from '../../../connectmobile/src/calendar-sync';

/** 0.15.4252 (FT-17): two-way calendar sync with Google and Outlook. A person connects their own calendar in Profile. An administrator turns it on and enters the provider app in the one Calendar catalog card (Settings, Integrations); no environment client exists. */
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
export interface MyCalendarSync { items: CalendarConnection[]; enabled: boolean; providers: { provider: CalProvider; configured: boolean }[] }
export interface ExternalEvent { id: string; title: string; starts_on: string; ends_on: string; provider: CalProvider }
export interface CalendarSyncResult { pushed: number; pulled: number; conflicts: number; error: string | null }

const MINE = ['myCalendarSync'];

export const useMyCalendarSync = () => useQuery({ queryKey: MINE, queryFn: () => api.get<MyCalendarSync>(CALENDAR_SYNC_ENDPOINTS.list) });
/** My own upcoming events from the connected calendars, read only (never stored by the server). */
export const useMyCalendarSyncEvents = (enabled: boolean) =>
  useQuery({ queryKey: ['myCalendarSyncEvents'], enabled, queryFn: () => api.get<{ items: ExternalEvent[] }>(buildCalendarEventsRequest().path) });
export function useStartCalendarSync() {
  const qc = useQueryClient();
  return useMutation<{ url: string; provider: CalProvider }, ApiError, CalProvider>({
    mutationFn: (p) => {
      const req = buildCalendarConnectRequest((qc.getQueryData<MyCalendarSync>(MINE) ?? null) as CalendarSyncState | null, p);
      return api.post(req.path, { body: req.body ?? {} });
    },
  });
}
export function useSyncCalendarNow() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncResult, ApiError, string>({
    mutationFn: (id) => {
      const req = buildCalendarSyncRequest((qc.getQueryData<MyCalendarSync>(MINE) ?? null) as CalendarSyncState | null, id);
      return api.post(req.path, { body: req.body ?? {} });
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
export function useDisconnectCalendarSync() {
  const qc = useQueryClient();
  return useMutation<{ items: CalendarConnection[] }, ApiError, string>({
    mutationFn: (id) => api.del(buildCalendarDisconnectRequest(id).path) as Promise<{ items: CalendarConnection[] }>,
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); void qc.invalidateQueries({ queryKey: ['myCalendarSyncEvents'] }); },
  });
}
