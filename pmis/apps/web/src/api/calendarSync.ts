import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** 0.15.1620 (N-087): two-way calendar sync with Google and Outlook. Off until an admin turns it on (Settings, SLA and time, Calendar). */
export type CalProvider = 'google' | 'microsoft';
export interface CalendarSyncState {
  enabled: boolean;
  locked: boolean;
  poll_minutes: number;
  push: boolean;
  pull: boolean;
  pull_days: number;
  meetings: boolean;
  invitees: boolean;
  reminder_minutes: number;
  conflict_policy: string;
  version: number;
  redirect_uri: string | null;
  apps: { provider: CalProvider; configured: boolean; client_id: string | null }[];
}
export interface MyCalendarSync {
  enabled: boolean;
  providers: { provider: CalProvider; configured: boolean }[];
  accounts: { provider: CalProvider; label: string | null; status: 'active' | 'needs_reconnect'; connected_at?: string; last_sync_at?: string | null; last_error?: string | null }[];
}
export interface ExternalEvent { id: string; title: string; starts_on: string; ends_on: string; starts_at: string | null; ends_at: string | null; location: string | null; organizer: string | null; attendees: number; provider: CalProvider }
export interface CalendarSyncTest { provider: CalProvider; ok: boolean; code: string | null; checks?: Record<string, boolean>; checked_at?: string }

const ADMIN = ['calendarSyncAdmin'];
const MINE = ['myCalendarSync'];

export const useCalendarSyncAdmin = () => useQuery({ queryKey: ADMIN, queryFn: () => api.get<CalendarSyncState>('/settings/calendar-sync') });
export function useSetCalendarSync() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncState, ApiError, { version: number; body: { enabled: boolean; poll_minutes: number; push: boolean; pull: boolean; pull_days: number; meetings: boolean; invitees: boolean; reminder_minutes: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/settings/calendar-sync', { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ADMIN }); void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
export function useSetCalendarSyncApp() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncState, ApiError, { provider: CalProvider; body: { client_id: string; client_secret: string; reason: string } }>({
    mutationFn: ({ provider, body }) => api.put(`/settings/calendar-sync/apps/${provider}`, { body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ADMIN }); void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
export const useMyCalendarSync = () => useQuery({ queryKey: MINE, queryFn: () => api.get<MyCalendarSync>('/me/calendar-sync') });
export const useMyCalendarSyncEvents = (enabled: boolean) =>
  useQuery({ queryKey: ['myCalendarSyncEvents'], enabled, queryFn: () => api.get<{ items: ExternalEvent[] }>('/me/calendar-sync/events') });
export const useConnectCalendarSync = () => useMutation<{ url: string }, ApiError, CalProvider>({ mutationFn: (p) => api.post(`/me/calendar-sync/${p}/connect`, { body: {} }) });
export function useDisconnectCalendarSync() {
  const qc = useQueryClient();
  return useMutation<MyCalendarSync, ApiError, CalProvider>({
    mutationFn: (p) => api.del(`/me/calendar-sync/${p}`) as Promise<MyCalendarSync>,
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); void qc.invalidateQueries({ queryKey: ['myCalendarSyncEvents'] }); },
  });
}
export function useClearCalendarSyncApp() {
  const qc = useQueryClient();
  return useMutation<CalendarSyncState, ApiError, { provider: CalProvider; reason: string }>({
    mutationFn: ({ provider, reason }) => api.del(`/settings/calendar-sync/apps/${provider}`, { body: { reason } }) as Promise<CalendarSyncState>,
    onSettled: () => { void qc.invalidateQueries({ queryKey: ADMIN }); void qc.invalidateQueries({ queryKey: MINE }); },
  });
}
export const useTestCalendarSyncApp = () => useMutation<CalendarSyncTest, ApiError, CalProvider>({ mutationFn: (p) => api.post(`/settings/calendar-sync/apps/${p}/test`, { body: {} }) });
export const useTestMyCalendarSync = () => useMutation<CalendarSyncTest, ApiError, CalProvider>({ mutationFn: (p) => api.post(`/me/calendar-sync/${p}/test`, { body: {} }) });
export function useSyncMyCalendarNow() {
  const qc = useQueryClient();
  return useMutation<{ provider: CalProvider; ok: boolean; code: string | null }, ApiError, CalProvider>({
    mutationFn: (p) => api.post(`/me/calendar-sync/${p}/sync`, { body: {} }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: MINE }); void qc.invalidateQueries({ queryKey: ['myCalendarSyncEvents'] }); },
  });
}
