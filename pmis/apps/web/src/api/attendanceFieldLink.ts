import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';
import type { AttendanceEntry, AttendancePosition } from './attendance';

/** ISDP-07 (migration 9957): clock-in linked to the explicitly chosen task, site, Permit to Work,
 * contractors team, EHS photo and team count/members, with an aggregated distance report. */
export interface AttendanceFieldLink {
  id: string; entry_id: string; user_id: string; site_id: string | null; site_code: string | null;
  task_id: string | null;
  ptw_record_id: string | null; ptw_entity_id: string | null; ptw_no: string | null;
  team_record_id: string | null; team_entity_id: string | null; team_name: string | null;
  contractor_name: string | null; team_member_user_ids: string[];
  ehs_attachment_id: string | null; team_count: number | null;
  distance_m: number | null; radius_m: number | null; on_site: boolean | null;
  source: 'online' | 'offline' | 'mobile'; client_action_id: string | null; created_at: string;
}
export interface AttendanceFieldLinkConfig {
  enabled: boolean; require_task: boolean; require_site: boolean; require_ptw: boolean;
  require_ehs_photo: boolean; require_contractor_team: boolean; require_team_count: boolean;
  require_ptw_valid_on_punch_date: boolean; require_team_active: boolean;
  max_team_count: number; link_window_days: number; offline_enabled: boolean;
  notify_on_link: boolean; notify_out_of_range: boolean; auto_flag_out_of_range: boolean;
  distance_report_enabled: boolean; ai_draft_enabled: boolean;
}
export interface AttendanceFieldLinkConfigState { version: number; field_link: AttendanceFieldLinkConfig }
export interface AttendanceFieldTaskOption {
  task_id: string; code: string; name_en: string; name_ar: string | null; state: string;
  planned_start: string | null; planned_date: string | null; due_date: string | null;
}
export interface AttendanceFieldPtwOption {
  record_id: string; entity_id: string; ptw_no: string | null; work_type: string | null;
  hazard_level: string | null; status: string | null; valid_from: string | null;
  valid_to: string | null; crew_size: string | null; team_ref: string | null;
}
export interface AttendanceFieldTeamOption {
  record_id: string; entity_id: string; team_name: string | null; team_type: string | null;
  contractor_name: string | null; team_status: string; team_lead_user: string | null;
}
export interface AttendanceFieldOptions {
  enabled: boolean; field_link: AttendanceFieldLinkConfig; site_id: string;
  tasks: AttendanceFieldTaskOption[]; permits_to_work: AttendanceFieldPtwOption[];
  contractor_teams: AttendanceFieldTeamOption[];
}
export interface AttendanceDistanceTotals {
  punches: number; linked: number; unlinked: number; on_site: number; out_of_range: number;
  avg_distance_m: number | null; max_distance_m: number | null; avg_out_distance_m: number | null;
  team_people: number; ehs_photos: number; permits_to_work: number; contractor_teams: number; tasks: number;
}
export interface AttendanceDistanceGroup {
  punches?: number; linked: number; out_of_range: number;
  avg_distance_m: number | null; max_distance_m: number | null; team_people: number; ehs_photos?: number;
}
export interface AttendanceDistanceReport {
  from: string; to: string; totals: AttendanceDistanceTotals;
  by_site: (AttendanceDistanceGroup & { site_id: string | null; site_code: string | null })[];
  by_day: (AttendanceDistanceGroup & { date: string })[];
  by_task: (AttendanceDistanceGroup & { task_id: string; code: string | null; name_en: string | null; name_ar: string | null })[];
  by_ptw: (AttendanceDistanceGroup & { ptw_entity_id: string; ptw_no: string | null; work_type: string | null; status: string | null })[];
  by_team: (AttendanceDistanceGroup & { team_entity_id: string; team_name: string | null; contractor_name: string | null; team_type: string | null })[];
  rows: Record<string, unknown>[];
}
export interface AttendanceFieldDashboard {
  date: string; enabled: boolean; punches: number; linked: number; open: number;
  out_of_range: number; avg_distance_m: number | null; team_people: number; ehs_photos: number;
  permits_to_work: number; contractor_teams: number; tasks: number;
}
export interface AttendanceFieldLinkInput {
  task_id?: string; ptw_record_id?: string; team_record_id?: string; ehs_attachment_id?: string;
  team_count?: number; team_member_user_ids?: string[];
  client_action_id?: string; source?: 'online' | 'offline' | 'mobile';
}
export type AttendanceClockInFieldInput = AttendancePosition & Omit<AttendanceFieldLinkInput, 'client_action_id'> & {
  link_client_action_id?: string;
};

export const useAttendanceFieldOptions = (siteId: string, enabled = true) =>
  useQuery({
    queryKey: ['attendance', 'field-options', siteId],
    enabled: enabled && siteId.length > 0 && siteId !== 'elsewhere',
    queryFn: () => api.get<AttendanceFieldOptions>('/me/attendance/field-options', { query: { site_id: siteId } }),
  });
export const useAttendanceFieldLinkConfig = () =>
  useQuery({ queryKey: ['attendance', 'field-link', 'config'], queryFn: () => api.get<AttendanceFieldLinkConfigState>('/admin/attendance/field-link/config') });
export const useAttendanceDistanceReport = (from: string, to: string, enabled = true) =>
  useQuery({ queryKey: ['attendance', 'distance-report', from, to], enabled, queryFn: () => api.get<AttendanceDistanceReport>('/admin/attendance/distance-report', { query: { from, to } }) });
export const useAttendanceFieldDashboard = () =>
  useQuery({ queryKey: ['attendance', 'field-dashboard'], queryFn: () => api.get<AttendanceFieldDashboard>('/admin/attendance/field-dashboard') });

const useInvalidate = () => { const qc = useQueryClient(); return () => { void qc.invalidateQueries({ queryKey: ['attendance'] }); }; };
export const useClockInField = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceEntry & { field_link: AttendanceFieldLink }, ApiError, AttendanceClockInFieldInput>({
    mutationFn: (body) => api.post('/me/attendance/clock-in-field', { body }),
    onSettled: inv,
  });
};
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
export const useAttendanceFieldAskDraft = () =>
  useMutation<Record<string, unknown>, ApiError, { from: string; to: string }>({
    mutationFn: (body) => api.post('/admin/attendance/field-ask-draft', { body }),
  });
export const attendanceDistanceCsvUrl = (apiBase: string, from: string, to: string) =>
  `${apiBase}/admin/attendance/distance-report.csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
