import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ISDP-07 (migration 9957): clock-in linked to task, site, work order, EHS photo, team count. */
export interface AttendanceFieldLink {
  id: string; entry_id: string; user_id: string; site_id: string | null; site_code: string | null;
  task_id: string | null; work_order_record_id: string | null; work_order_entity_id: string | null;
  work_order_no: string | null; ehs_attachment_id: string | null; team_count: number | null;
  distance_m: number | null; radius_m: number | null; on_site: boolean | null;
  source: 'online' | 'offline' | 'mobile'; client_action_id: string | null; created_at: string;
}
export interface AttendanceFieldLinkConfig {
  enabled: boolean; require_task: boolean; require_site: boolean; require_work_order: boolean;
  require_ehs_photo: boolean; require_team_count: boolean; max_team_count: number;
  link_window_days: number; offline_enabled: boolean; notify_on_link: boolean;
  notify_out_of_range: boolean; auto_flag_out_of_range: boolean;
  distance_report_enabled: boolean; ai_draft_enabled: boolean;
}
export interface AttendanceFieldLinkConfigState { version: number; field_link: AttendanceFieldLinkConfig }
export interface AttendanceDistanceTotals {
  punches: number; linked: number; unlinked: number; on_site: number; out_of_range: number;
  avg_distance_m: number | null; max_distance_m: number | null; avg_out_distance_m: number | null;
  team_people: number; ehs_photos: number; work_orders: number;
}
export interface AttendanceDistanceReport {
  from: string; to: string; totals: AttendanceDistanceTotals;
  by_site: { site_id: string | null; site_code: string | null; punches: number; linked: number; out_of_range: number; avg_distance_m: number | null; max_distance_m: number | null; team_people: number; ehs_photos: number }[];
  rows: Record<string, unknown>[];
}
export interface AttendanceFieldDashboard {
  date: string; enabled: boolean; punches: number; linked: number; open: number;
  out_of_range: number; avg_distance_m: number | null; team_people: number; ehs_photos: number;
}
export interface AttendanceFieldLinkInput {
  task_id?: string; work_order_record_id?: string; ehs_attachment_id?: string;
  team_count?: number; client_action_id?: string; source?: 'online' | 'offline' | 'mobile';
}

export const useAttendanceFieldLinkConfig = () =>
  useQuery({ queryKey: ['attendance', 'field-link', 'config'], queryFn: () => api.get<AttendanceFieldLinkConfigState>('/admin/attendance/field-link/config') });
export const useAttendanceDistanceReport = (from: string, to: string, enabled = true) =>
  useQuery({ queryKey: ['attendance', 'distance-report', from, to], enabled, queryFn: () => api.get<AttendanceDistanceReport>('/admin/attendance/distance-report', { query: { from, to } }) });
export const useAttendanceFieldDashboard = () =>
  useQuery({ queryKey: ['attendance', 'field-dashboard'], queryFn: () => api.get<AttendanceFieldDashboard>('/admin/attendance/field-dashboard') });

const useInvalidate = () => { const qc = useQueryClient(); return () => { void qc.invalidateQueries({ queryKey: ['attendance'] }); }; };
export const useLinkAttendanceField = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceFieldLink, ApiError, { entryId: string; body: AttendanceFieldLinkInput }>({
    mutationFn: ({ entryId, body }) => api.post(`/me/attendance/entries/${entryId}/field-link`, { body }),
    onSettled: inv,
  });
};
export const useSaveAttendanceFieldLinkConfig = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceFieldLinkConfigState, ApiError, { version: number; body: Partial<AttendanceFieldLinkConfig> & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/attendance/field-link/config', { version, body }),
    onSettled: inv,
  });
};
