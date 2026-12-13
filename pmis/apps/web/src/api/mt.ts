// Meetings in Connect (M3 of the 2026-12-02 communication program, migration 2120, contract 0.15.2120) and the availability status (the M7 picker).
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { MyPresence, Meeting, MeetingFeatures, MeetingFeaturesState, MeetingSummary, Page, PresenceEntry } from './types';

export type MeetingUpsert = {
  title: string; body?: string; site_id?: string | null; starts_at: string; ends_at: string;
  provider?: 'none' | 'zoom' | 'google_meet' | 'teams' | 'other'; join_url?: string | null; location?: string | null;
};
export type MeetingCreate = MeetingUpsert & { participants: { user_id: string; role?: 'required' | 'optional' }[] };
export type PresenceInput = { status: 'available' | 'busy' | 'away' | 'dnd'; message?: string | null; until?: string | null };

const refreshMeetings = (qc: QueryClient) => { void qc.invalidateQueries({ queryKey: ['meetings'] }); };

export const useMeetingsFeatures = (enabled = true) => useQuery({ queryKey: ['meetings-features'], enabled, queryFn: () => api.get<MeetingFeatures>('/meetings/features') });

/** 2121: the site-level minutes list for the Site page (any site viewer; every read is audited server-side). */
export interface SiteMeetingSummary { id: string; title: string; starts_at: string; ends_at: string; status: string; has_minutes: boolean; minutes_at: string | null; mine: boolean }
export interface SiteMeetingView { id: string; title: string; body: string; site_id: string | null; starts_at: string; ends_at: string; status: string; minutes: string | null; minutes_at: string | null; minutes_by: { id: string; name: string } | null }
export const useSiteMinutes = (siteId: string, enabled = true) =>
  useQuery({ queryKey: ['site-minutes', siteId], enabled, queryFn: () => api.get<{ items: SiteMeetingSummary[] }>(`/meetings/site/${siteId}/minutes`) });
export const useSiteMeetingView = (id: string | null) =>
  useQuery({ queryKey: ['site-meeting-view', id], enabled: id !== null, queryFn: () => api.get<SiteMeetingView>(`/meetings/${id}/site-view`) });

export const useMeetings = (past: boolean, enabled = true, siteId?: string) =>
  useQuery({ queryKey: ['meetings', { past, site: siteId ?? '' }], enabled, queryFn: () => api.get<Page<MeetingSummary>>('/meetings', { query: { past: past || undefined, site_id: siteId, limit: 50 } }) });

export const useMeeting = (id: string | undefined) => useQuery({ queryKey: ['meetings', 'one', id], enabled: !!id, queryFn: () => api.get<Meeting>(`/meetings/${id}`) });

export function useCreateMeeting() {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, MeetingCreate>({ mutationFn: (body) => api.post('/meetings', { body }), onSettled: () => refreshMeetings(qc) });
}

export function useUpdateMeeting(id: string) {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, { version: number; body: MeetingUpsert }>({
    mutationFn: ({ version, body }) => api.patch(`/meetings/${id}`, { version, body }), onSettled: () => refreshMeetings(qc),
  });
}

export function useCancelMeeting(id: string) {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, { reason?: string }>({ mutationFn: (body) => api.post(`/meetings/${id}/cancel`, { body }), onSettled: () => refreshMeetings(qc) });
}

export function useRespondMeeting(id: string) {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, { rsvp: 'yes' | 'no' | 'maybe' }>({ mutationFn: (body) => api.post(`/meetings/${id}/respond`, { body }), onSettled: () => refreshMeetings(qc) });
}

export function useSetMeetingMinutes(id: string) {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, { version: number; minutes: string }>({
    mutationFn: ({ version, minutes }) => api.put(`/meetings/${id}/minutes`, { version, body: { minutes } }), onSettled: () => refreshMeetings(qc),
  });
}

export function useAddMeetingDecision(id: string) {
  const qc = useQueryClient();
  return useMutation<Meeting, ApiError, { body: string }>({ mutationFn: (body) => api.post(`/meetings/${id}/decisions`, { body }), onSettled: () => refreshMeetings(qc) });
}

export function useLinkDecisionTask() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { decisionId: string; task_id: string }>({
    mutationFn: ({ decisionId, task_id }) => api.post(`/meetings/decisions/${decisionId}/task`, { body: { task_id } }), onSettled: () => refreshMeetings(qc),
  });
}

// The availability status (the M7 picker, shipped with M3).
export const useSetMyPresence = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, PresenceInput>({ mutationFn: (body) => api.put<void>('/me/presence', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['presence'] }); void qc.invalidateQueries({ queryKey: ['my-presence'] }); } });
};
// M7 (9414): my own status with the auto-Away setting, the setting itself, and the activity heartbeat.
export const useMyPresence = () => useQuery({ queryKey: ['my-presence'], staleTime: 30_000, queryFn: () => api.get<MyPresence>('/me/presence') });
export const useSetMyPresenceSettings = () => {
  const qc = useQueryClient();
  return useMutation<void, ApiError, { auto_away: boolean; auto_away_minutes?: number }>({ mutationFn: (body) => api.put<void>('/me/presence/settings', { body }), onSettled: () => { void qc.invalidateQueries({ queryKey: ['presence'] }); void qc.invalidateQueries({ queryKey: ['my-presence'] }); } });
};
export const touchMyPresence = () => api.post<void>('/me/presence/touch', {});

export const usePresenceOf = (ids: string[]) =>
  useQuery({ queryKey: ['presence', ids.slice().sort().join(',')], enabled: ids.length > 0, staleTime: 30_000, queryFn: () => api.get<Record<string, PresenceEntry>>('/meetings/presence', { query: { users: ids.join(',') } }) });

// Settings > Connect > Meetings.
export const useMeetingsSettings = (enabled = true) => useQuery({ queryKey: ['meetings-settings'], enabled, queryFn: () => api.get<MeetingFeaturesState>('/settings/meetings-features'), staleTime: 30_000 });

export function useSetMeetingsSettings() {
  const qc = useQueryClient();
  return useMutation<MeetingFeaturesState, ApiError, { version?: number; reason: string; value: Partial<MeetingFeatures> }>({
    mutationFn: ({ version, reason, value }) => api.put('/settings/meetings-features', { version, body: { reason, value } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['meetings-settings'] }); void qc.invalidateQueries({ queryKey: ['meetings-features'] }); },
  });
}
