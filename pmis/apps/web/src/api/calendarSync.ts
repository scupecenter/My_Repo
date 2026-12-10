import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** 0.15.4252 (FT-17): two-way calendar sync with Google and Outlook. A person connects their own calendar in Profile. An administrator turns it on and enters the provider app in Settings (SLA and time, Calendar); the server environment is the fallback. */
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
export interface CalendarSyncState {
  enabled: boolean;
  locked: boolean;
  poll_minutes: number;
  push: boolean;
  pull: boolean;
  pull_days: number;
  version: number;
  redirect_uri: string | null;
  apps: { provider: CalProvider; configured: boolean; client_id: string | null }[];
}
export interface MyCalendarSync { items: CalendarConnection[]; enabled: boolean; providers: { provider: CalProvider; configured: boolean }[] }
export interface ExternalEvent { id: string; title: string; starts_on: string; ends_on: string; provider: CalProvider }
export interface CalendarSyncResult { pushed: number; pulled: number; conflicts: number; error: string | null }

const MINE = ['myCalendarSync'];
const ADMIN = ['calendarSyncAdmin'];

export const useMyCalendarSync = () => useQuery({ queryKey: MINE, queryFn: () => api.get<MyCalendarSync>('/me/calendar-sync') });
/** My own upcoming events from the connected calendars, read only (never stored by the server). */
export const useMyCalendarSyncEvents = (enabled: boolean) =>
  useQuery({ queryKey: ['myCalendarSyncEvents'], enabled, queryFn: () => api.get<{ items: ExternalEvent[] }>('/me/calendar-sync/events') });
export const useCalendarSyncAdmin = () => useQuery({ queryKey: ADMIN, queryFn: () => api.get<CalendarSyncState>('/settings/calendar-sync') });
export function useSetCalendarSync() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncState, ApiError, { version: number; body: { enabled: boolean; poll_minutes: number; push: boolean; pull: boolean; pull_days: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/calendar-sync', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ADMIN }); void qc.invalidateQueries({ queryKey: MINE }); void qc.invalidateQueries({ queryKey: ['myCalendarSyncEvents'] }); },
  });
}
export function useSetCalendarSyncApp() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncState, ApiError, { provider: CalProvider; body: { client_id: string; client_secret: string; reason: string } }>({
    mutationFn: ({ provider, body }) => api.put(`/settings/calendar-sync/apps/${provider}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ADMIN }); void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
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
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); void qc.invalidateQueries({ queryKey: ['myCalendarSyncEvents'] }); },
  });
}
