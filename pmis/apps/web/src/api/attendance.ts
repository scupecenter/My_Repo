import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** Contract 0.15.9416: M4 Attendance (clock-in and clock-out with GPS at the site). The database decides every rule. */
export interface AttendanceEntry {
  id: string; user_id: string; display_name?: string; site_id: string | null; site_code: string | null; task_id: string | null; shift_code: string | null; local_date: string;
  in_at: string; out_at: string | null; raw_in_at: string; raw_out_at: string | null;
  in_distance_m: number | null; in_radius_m: number; in_on_site: boolean; in_accuracy_m: number;
  out_distance_m: number | null; out_on_site: boolean | null; out_accuracy_m: number | null;
  in_reason?: string | null; in_captured_at?: string | null; in_client_action_id?: string | null;
  out_reason?: string | null; out_captured_at?: string | null; out_client_action_id?: string | null;
  decided_by?: string | null; decided_at?: string | null; decision_note?: string | null;
  approval: 'none' | 'pending' | 'approved' | 'rejected'; adjusted: boolean; open: boolean; minutes?: number | null; late_min?: number;
}
export interface AttendanceToday { enabled: boolean; off_site_clock_enabled?: boolean; open: AttendanceEntry | null; recent: AttendanceEntry[] }
export interface AttendanceSite { site_id: string; site_code: string; latitude: number | null; longitude: number | null; has_coords: boolean; radius_m: number; open_tasks: number; can_clock: boolean; reason?: 'no_plan' | 'outside_dates' | null; plan_start?: string | null; plan_end?: string | null }
interface AttendanceShift { code: string; start: string; end: string; grace_min?: number; name_en?: string | null; name_ar?: string | null }
export interface AttendanceConfig {
  version: number; enabled: boolean; clock_in_enabled: boolean; clock_out_enabled: boolean;
  radius_m: number; site_radius: Record<string, number>; beyond_radius: 'refuse' | 'mark_off_site';
  off_site_clock_enabled: boolean; off_site_approval: boolean; off_site_reason_required: boolean; accuracy_floor_m: number;
  offline_queue_enabled: boolean; offline_max_age_hours: number; captured_at_future_tolerance_min: number;
  notifications_enabled: boolean; notify_approver_on_off_site: boolean; notify_employee_on_decision: boolean;
  audit_enabled: true; shifts: AttendanceShift[]; shift_assign: Record<string, string>; holiday_clock_in: 'allow' | 'flag'; approval_sla_hours: number; approval_notify: boolean;
}
export type AttendanceConfigInput = Partial<Omit<AttendanceConfig, 'version'>>;
export interface AttendanceDaily {
  date: string; is_workday: boolean; holiday: string | null; holiday_ar?: string | null; holiday_kind?: string | null; weekend?: boolean; rows: AttendanceEntry[];
  not_punched?: { user_id: string; display_name: string; shift_code: string }[] | null;
}
export interface AttendanceHolidays { year: number; items: { date: string; name: string; name_ar?: string | null; kind?: string | null; tentative: boolean }[] }
export interface AttendancePosition { site_id?: string; latitude: number; longitude: number; accuracy_m: number; reason?: string; captured_at?: string; client_action_id?: string }

export const useAttendanceToday = () => useQuery({ queryKey: ['attendance', 'today'], queryFn: () => api.get<AttendanceToday>('/me/attendance') });
export const useAttendanceSites = (enabled: boolean) => useQuery({ queryKey: ['attendance', 'sites'], enabled, queryFn: () => api.get<{ items: AttendanceSite[] }>('/me/attendance/sites') });
export const useAttendanceConfig = () => useQuery({ queryKey: ['attendance', 'config'], queryFn: () => api.get<AttendanceConfig>('/admin/attendance/config') });
type AttendanceReason = 'pending_decision' | 'out_of_range' | 'missing_clock_out' | 'late' | 'on_absence' | 'on_holiday';
export interface AttendanceExceptionItem extends AttendanceEntry { reasons: AttendanceReason[] }
export const useAttendanceExceptions = (from: string, to: string) => useQuery({ queryKey: ['attendance', 'exceptions', from, to], queryFn: () => api.get<{ from: string; to: string; items: AttendanceExceptionItem[] }>('/admin/attendance/exceptions', { query: { from, to } }) });
export interface AttendancePmoLinkage { project_ref: string | null; plan_item_ref: string | null; pmo_request_ref: string | null; responsible_ref: string | null; due_date: string | null }
export interface AttendanceRegisterItem extends AttendanceEntry { display_name?: string; project_id: string | null; project_code: string | null; state: string; linkage: AttendancePmoLinkage }
export interface AttendanceRegister {
  perspective: 'pmo' | 'project'; project_id: string | null; from: string; to: string;
  totals: { entries: number; open: number; pending: number; approved: number; rejected: number; on_site: number; people: number; linked: number };
  items: AttendanceRegisterItem[];
  timesheets: { totals: { weeks: number; submitted: number; approved: number; returned: number; linked: number };
    items: { id: string; person_id: string; display_name: string; week_start: string; state: string; linkage: AttendancePmoLinkage }[] };
}
/** One central register, two perspectives (9490): PMO all allowed, a project only its own. */
export const useAttendanceRegister = (perspective: 'pmo' | 'project', projectId?: string, from?: string, to?: string) =>
  useQuery({ queryKey: ['attendance', 'register', perspective, projectId ?? '', from ?? '', to ?? ''],
    queryFn: () => api.get<AttendanceRegister>('/admin/attendance/register', { query: { perspective, ...(projectId ? { project_id: projectId } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) } }) });
export const useAttendanceDaily = (date: string) => useQuery({ queryKey: ['attendance', 'daily', date], queryFn: () => api.get<AttendanceDaily>('/admin/attendance/daily', { query: { date } }) });
export const useAttendanceHolidays = (year: number) => useQuery({ queryKey: ['attendance', 'holidays', year], queryFn: () => api.get<AttendanceHolidays>('/admin/attendance/holidays', { query: { year: String(year) } }) });

const useInvalidate = () => { const qc = useQueryClient(); return () => { void qc.invalidateQueries({ queryKey: ['attendance'] }); }; };
export interface AttendanceLinkageInput { kind: 'attendance' | 'timesheet'; id: string; project_id: string | null; plan_item_id: string | null; pmo_request_ref: string | null; responsible_id: string | null; due_date: string | null }
export interface AttendanceLinkageResult { kind: 'attendance' | 'timesheet'; id: string; linkage: AttendancePmoLinkage }
/** Assign or clear (all five null) the PMO linkage of one register row; the door (9490) validates and audits. */
export const useSetAttendanceLinkage = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceLinkageResult, ApiError, AttendanceLinkageInput>({
    mutationFn: (body) => api.post('/admin/attendance/linkage', { body }),
    onSettled: inv,
  });
};
export const useClockIn = () => { const inv = useInvalidate(); return useMutation<AttendanceEntry, ApiError, AttendancePosition>({ mutationFn: (body) => api.post('/me/attendance/clock-in', { body }), onSettled: inv }); };
export const useClockOut = () => { const inv = useInvalidate(); return useMutation<AttendanceEntry, ApiError, AttendancePosition>({ mutationFn: (body) => api.post('/me/attendance/clock-out', { body }), onSettled: inv }); };
export const useSaveAttendanceConfig = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceConfig, ApiError, { version: number; body: AttendanceConfigInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put('/admin/attendance/config', { version, body }),
    onSettled: inv,
  });
};
interface AttendanceApprovalItem extends AttendanceEntry { age_hours: number | null; overdue: boolean; decided_by_name: string | null; decided_at: string | null; decision_note: string | null }
export interface AttendanceApprovals { status: 'pending' | 'decided' | 'all'; sla_hours: number; pending: number; overdue: number; items: AttendanceApprovalItem[] }
export const useAttendanceApprovals = (status: 'pending' | 'decided', from: string, to: string) => useQuery({
  queryKey: ['attendance', 'approvals', status, from, to],
  queryFn: () => api.get<AttendanceApprovals>('/admin/attendance/approvals', { query: status === 'pending' ? { status } : { status, from, to } }),
});
export const useDecideManyAttendance = () => {
  const inv = useInvalidate();
  return useMutation<{ decided: number; items: AttendanceEntry[] }, ApiError, { ids: string[]; approve: boolean; note: string }>({
    mutationFn: (body) => api.post('/admin/attendance/entries/decide-many', { body }),
    onSettled: inv,
  });
};
export const useDecideAttendance = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceEntry, ApiError, { id: string; approve: boolean; note: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/admin/attendance/entries/${id}/decide`, { body }),
    onSettled: inv,
  });
};
export const useAdjustAttendance = () => {
  const inv = useInvalidate();
  return useMutation<AttendanceEntry, ApiError, { id: string; in_at?: string; out_at?: string; reason: string }>({
    mutationFn: ({ id, ...body }) => api.post(`/admin/attendance/entries/${id}/adjust`, { body }),
    onSettled: inv,
  });
};
export const attendanceCsvUrl = (apiBase: string, month: string) => `${apiBase}/admin/attendance/payroll.csv?month=${encodeURIComponent(month)}`;
