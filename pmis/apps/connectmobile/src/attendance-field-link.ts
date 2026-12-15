/**
 * ISDP-07 mobile surface: link the GPS clock-in to its task, site, corrective work order,
 * EHS photo and team count. This is a consumer of the one attendance engine (9416/9417/9418)
 * plus the field-link doors (9957); it is not a second attendance store. Punch events only:
 * the position is read once, on the button press; there is no continuous tracking. The EHS
 * photo bytes go through the one storage/attachment door first (profile attendance_ehs,
 * EXIF stripped server-side); only its attachment id rides in the link. Offline: the punch
 * and its link share one queue group and sync in order; both carry idempotency keys, so a
 * replay after a lost answer returns the first punch and the first link.
 */
export const ATTENDANCE_FIELD_LINK_ENDPOINTS = {
  clockInField: '/me/attendance/clock-in-field',
  config: '/admin/attendance/field-link/config',
  distanceReport: '/admin/attendance/distance-report',
  dashboard: '/admin/attendance/field-dashboard',
  askDraft: '/admin/attendance/field-ask-draft',
  link: (entryId: string) => `/me/attendance/entries/${entryId}/field-link`,
} as const;

export interface FieldLinkConfig {
  enabled: boolean;
  require_task: boolean;
  require_site: boolean;
  require_work_order: boolean;
  require_ehs_photo: boolean;
  require_team_count: boolean;
  max_team_count: number;
  link_window_days: number;
  offline_enabled: boolean;
  notify_on_link: boolean;
  notify_out_of_range: boolean;
  auto_flag_out_of_range: boolean;
  distance_report_enabled: boolean;
  ai_draft_enabled: boolean;
}

export const FIELD_LINK_DEFAULTS: FieldLinkConfig = {
  enabled: false, require_task: true, require_site: true, require_work_order: true,
  require_ehs_photo: true, require_team_count: true, max_team_count: 100, link_window_days: 7,
  offline_enabled: true, notify_on_link: false, notify_out_of_range: true,
  auto_flag_out_of_range: true, distance_report_enabled: true, ai_draft_enabled: false,
};

export interface FieldLinkDraft {
  siteId?: string;
  taskId?: string;
  workOrderRecordId?: string;
  ehsAttachmentId?: string;
  teamCount?: number;
}

export type FieldLinkRefusal =
  | 'disabled' | 'site_required' | 'task_required' | 'work_order_required'
  | 'ehs_photo_required' | 'team_count_required' | 'team_count_range';

/** The same required-field rules the server enforces, so the person sees the reason first. */
export function evaluateFieldLink(cfg: FieldLinkConfig, draft: FieldLinkDraft): { allowed: boolean; refusal?: FieldLinkRefusal } {
  if (!cfg.enabled) return { allowed: false, refusal: 'disabled' };
  if (cfg.require_site && !draft.siteId) return { allowed: false, refusal: 'site_required' };
  if (cfg.require_task && !draft.taskId) return { allowed: false, refusal: 'task_required' };
  if (cfg.require_work_order && !draft.workOrderRecordId) return { allowed: false, refusal: 'work_order_required' };
  if (cfg.require_ehs_photo && !draft.ehsAttachmentId) return { allowed: false, refusal: 'ehs_photo_required' };
  if (cfg.require_team_count && draft.teamCount === undefined) return { allowed: false, refusal: 'team_count_required' };
  if (draft.teamCount !== undefined && (!Number.isInteger(draft.teamCount) || draft.teamCount < 1 || draft.teamCount > cfg.max_team_count)) {
    return { allowed: false, refusal: 'team_count_range' };
  }
  return { allowed: true };
}

export interface FieldLinkQueueAction {
  id: string;
  kind: 'attendance_clock_in_field';
  groupId: string;
  label: string;
  payload: { endpoint: string; body: Record<string, unknown> };
  createdAt: string;
  state: 'waiting';
  tries: number;
}

/** Build the offline-queue action for the atomic clock-in + link door. */
export function buildClockInFieldAction(
  draft: FieldLinkDraft & { latitude: number; longitude: number; accuracyM: number; reason?: string; capturedAt: string },
  actionId: string,
  linkActionId: string,
): FieldLinkQueueAction {
  const body: Record<string, unknown> = {
    ...(draft.siteId ? { site_id: draft.siteId } : {}),
    latitude: draft.latitude, longitude: draft.longitude, accuracy_m: draft.accuracyM,
    ...(draft.reason?.trim() ? { reason: draft.reason.trim() } : {}),
    captured_at: draft.capturedAt, client_action_id: actionId,
    ...(draft.taskId ? { task_id: draft.taskId } : {}),
    ...(draft.workOrderRecordId ? { work_order_record_id: draft.workOrderRecordId } : {}),
    ...(draft.ehsAttachmentId ? { ehs_attachment_id: draft.ehsAttachmentId } : {}),
    ...(draft.teamCount !== undefined ? { team_count: draft.teamCount } : {}),
    link_client_action_id: linkActionId, source: 'offline',
  };
  return {
    id: actionId, kind: 'attendance_clock_in_field',
    groupId: `attendance:${draft.siteId ?? 'elsewhere'}`, label: 'clock_in_field',
    payload: { endpoint: ATTENDANCE_FIELD_LINK_ENDPOINTS.clockInField, body },
    createdAt: draft.capturedAt, state: 'waiting', tries: 0,
  };
}

export const ATTENDANCE_FIELD_LINK_LABELS = {
  en: {
    title: 'Field clock-in', task: 'Task', workOrder: 'Work order', ehsPhoto: 'EHS photo',
    teamCount: 'Team on site', distance: '{{distance}} m from the site (allowed {{radius}} m)',
    queuedOffline: 'Saved on the device; it will sync when the connection returns.',
    disabled: 'Field clock-in linking is switched off.',
  },
  ar: {
    title: 'تسجيل حضور ميداني', task: 'المهمة', workOrder: 'أمر العمل', ehsPhoto: 'صورة السلامة',
    teamCount: 'عدد الفريق في الموقع', distance: '{{distance}} م من الموقع (المسموح {{radius}} م)',
    queuedOffline: 'حُفظ على الجهاز وسيُزامَن عند عودة الاتصال.',
    disabled: 'ربط تسجيل الحضور الميداني مطفأ.',
  },
} as const;
