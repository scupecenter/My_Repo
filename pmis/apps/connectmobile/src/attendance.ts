/**
 * Connect Mobile GPS clock-in / clock-out (attendance).
 *
 * This is the mobile surface of the one attendance engine, not a second one:
 * the server doors are `GET /me/attendance`, `GET /me/attendance/sites`,
 * `POST /me/attendance/clock-in` and `POST /me/attendance/clock-out`, the
 * settings authority is the server `attendance.config` (enabled, radius_m,
 * per-site site_radius, beyond_radius refuse|mark_off_site, off_site_approval,
 * accuracy_floor_m, shifts), off-site decisions are the admin approval flow
 * (`GET /admin/attendance/approvals`, decide / decide-many, admin.settings),
 * reports read under `attendance.read`, and every punch, decision and
 * adjustment is audited on the server with immutable raw punches. The mobile
 * settings section (`settings.attendance`, OFF by default) only governs this
 * surface: whether it shows, the geofence preview, off-site reason/approval,
 * the offline queue and which central-unit notifications fire. Radius and
 * accuracy values here are the preview/default; when the server config is
 * loaded its radius_m / site_radius / accuracy_floor_m win, and the server
 * re-checks distance, accuracy, site access and the one-open-punch rule on
 * every punch. Punch events only: the position is read once, on the button
 * press; there is no continuous tracking.
 */
import type { ConnectMobileSettings } from './settings.js';
import type { ConnectMobileAction, SendOutcome } from './sync.js';

export const ATTENDANCE_ENDPOINTS = {
  today: '/me/attendance',
  sites: '/me/attendance/sites',
  clockIn: '/me/attendance/clock-in',
  clockOut: '/me/attendance/clock-out',
  config: '/admin/attendance/config',
  approvals: '/admin/attendance/approvals',
  decideMany: '/admin/attendance/entries/decide-many',
} as const;

/**
 * Notification kinds, all from the central notifications unit (topics and
 * methods are configured there, never in a second matrix): an off-site punch
 * waiting for a decision raises `approval_due` to the approvers, the decision
 * raises `system` to the person, and a punch emits the outbound
 * `attendance_punched` event (ids and side only, never coordinates).
 */
export const ATTENDANCE_NOTIFICATION_KINDS = {
  offSitePending: 'approval_due',
  decision: 'system',
  punched: 'attendance_punched',
} as const;

/** Deep-link route of the attendance screen in the shell. */
export const ATTENDANCE_ROUTE_ID = 'attendance';

export type PunchKind = 'clock_in' | 'clock_out';

export interface GpsReading {
  latitude: number;
  longitude: number;
  /** GPS accuracy radius in metres; smaller is better. */
  accuracyM: number;
  /** ISO time the reading was taken on the device. */
  capturedAt: string;
}

/** A site the person may clock at, as `GET /me/attendance/sites` returns it. */
export interface AttendanceSiteRef {
  siteId: string;
  siteCode: string | null;
  latitude: number | null;
  longitude: number | null;
  /** Radius that applies to this site (server per-site override or default). */
  radiusM: number;
  canClock: boolean;
  reason?: 'no_plan' | 'outside_dates' | null;
}

/** The server `attendance.config` values the preview mirrors when loaded. */
export interface ServerAttendanceConfig {
  enabled: boolean;
  radius_m: number;
  site_radius: Record<string, number>;
  beyond_radius: 'refuse' | 'mark_off_site';
  /** Clock-in from another place (no site_id): server switch, default false. A reason is always required and the punch always waits for an admin decision. */
  off_site_clock_enabled?: boolean;
  off_site_approval: boolean;
  accuracy_floor_m: number;
}

export type PunchRefusal =
  | 'mobile_disabled'
  | 'attendance_disabled'
  | 'server_disabled'
  | 'kind_disabled'
  | 'invalid_position'
  | 'accuracy_too_low'
  | 'site_not_clockable'
  | 'off_site_disabled'
  | 'outside_radius'
  | 'reason_required';

export interface PunchEvaluation {
  allowed: boolean;
  refusal?: PunchRefusal;
  /** True inside the site radius, false outside/elsewhere, null when unknown (clock-out with a weak reading). */
  onSite: boolean | null;
  distanceM: number | null;
  radiusM: number;
  accuracyOk: boolean;
  requiresReason: boolean;
  /** The punch will wait for an admin decision (off-site approval flow). */
  approvalPending: boolean;
}

/** Metres between two points (haversine, earth radius 6371000 — the same formula as the server). */
export function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = (d: number): number => (d * Math.PI) / 180;
  const s = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLon - aLon) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(s)));
}

const validReading = (g: GpsReading): boolean =>
  Number.isFinite(g.latitude) && g.latitude >= -90 && g.latitude <= 90 &&
  Number.isFinite(g.longitude) && g.longitude >= -180 && g.longitude <= 180 &&
  Number.isFinite(g.accuracyM) && g.accuracyM >= 0;

/**
 * Decide, on the device, whether a punch may be taken — the same rules the
 * server enforces, so the person sees the reason before sending. Clock-out
 * is never trapped: a weak reading or an off-site position still clocks out
 * (flagged), it is never refused for distance or accuracy.
 */
export function evaluatePunch(
  settings: ConnectMobileSettings,
  server: ServerAttendanceConfig | null,
  kind: PunchKind,
  site: AttendanceSiteRef | null,
  reading: GpsReading,
  reason?: string,
): PunchEvaluation {
  const a = settings.attendance;
  const radiusM = site && a.perSiteRadiusEnabled
    ? site.radiusM
    : (server?.radius_m ?? a.radiusM);
  const accuracyLimit = server?.accuracy_floor_m ?? a.accuracyThresholdM;
  const accuracyOk = validReading(reading) && reading.accuracyM <= accuracyLimit;
  const dist = site && site.latitude !== null && site.longitude !== null && validReading(reading)
    ? distanceM(site.latitude, site.longitude, reading.latitude, reading.longitude)
    : null;
  const onSite = dist === null ? (site ? null : false) : dist <= radiusM;
  const base = { onSite, distanceM: dist, radiusM, accuracyOk, requiresReason: false, approvalPending: false };
  const refuse = (refusal: PunchRefusal, extra: Partial<PunchEvaluation> = {}): PunchEvaluation =>
    ({ allowed: false, refusal, ...base, ...extra });

  if (!settings.enabled || settings.killSwitch) return refuse('mobile_disabled');
  if (!a.enabled) return refuse('attendance_disabled');
  if (server && !server.enabled) return refuse('server_disabled');
  if (kind === 'clock_in' && !a.clockInEnabled) return refuse('kind_disabled');
  if (kind === 'clock_out' && !a.clockOutEnabled) return refuse('kind_disabled');
  if (!validReading(reading)) return refuse('invalid_position');

  if (kind === 'clock_out') {
    // Never trapped: record the punch; a weak reading leaves onSite unknown.
    return { allowed: true, ...base, onSite: accuracyOk ? onSite : null };
  }

  if (!accuracyOk) return refuse('accuracy_too_low');
  if (site && !site.canClock) return refuse('site_not_clockable');
  if (onSite) return { allowed: true, ...base };

  // Off-site / elsewhere clock-in.
  if (!a.offSiteClockEnabled) return refuse(site ? 'outside_radius' : 'off_site_disabled');
  if (!site && server && !server.off_site_clock_enabled) return refuse('off_site_disabled');
  if (site && server && server.beyond_radius === 'refuse') return refuse('outside_radius');
  const requiresReason = !site || a.offSiteReasonRequired;
  if (requiresReason && (!reason || reason.trim().length < 3)) {
    return refuse('reason_required', { requiresReason });
  }
  const approvalPending = !site || (a.offSiteApprovalRequired && (server ? server.off_site_approval : true));
  return { allowed: true, ...base, requiresReason, approvalPending };
}

/** The exact body the clock doors take; `reason` rides only on an off-site punch. */
export interface PunchBody {
  site_id?: string;
  latitude: number;
  longitude: number;
  accuracy_m: number;
  reason?: string;
  captured_at: string;
  client_action_id: string;
}

export interface PunchDraft {
  kind: PunchKind;
  site: AttendanceSiteRef | null;
  reading: GpsReading;
  reason?: string;
  evaluation: PunchEvaluation;
}

export const ATTENDANCE_ACTION_KINDS = {
  clockIn: 'attendance_clock_in',
  clockOut: 'attendance_clock_out',
} as const;

/**
 * Build the offline-queue action for a punch. The action id is the
 * Idempotency-Key, so a replay after a lost answer returns the first punch
 * instead of a second one; clock-in and clock-out of one site share a group
 * so they sync in order and stop together on attention. Approvals are never
 * queued — only the punch itself is; the decision stays online-only.
 */
export function buildPunchAction(draft: PunchDraft, actionId: string): ConnectMobileAction {
  const body: PunchBody = {
    ...(draft.site ? { site_id: draft.site.siteId } : {}),
    latitude: draft.reading.latitude,
    longitude: draft.reading.longitude,
    accuracy_m: draft.reading.accuracyM,
    ...(draft.evaluation.onSite === false && draft.reason?.trim() ? { reason: draft.reason.trim() } : {}),
    captured_at: draft.reading.capturedAt,
    client_action_id: actionId,
  };
  return {
    id: actionId,
    kind: draft.kind === 'clock_in' ? ATTENDANCE_ACTION_KINDS.clockIn : ATTENDANCE_ACTION_KINDS.clockOut,
    groupId: `attendance:${draft.site?.siteId ?? 'elsewhere'}`,
    label: draft.kind,
    payload: { endpoint: draft.kind === 'clock_in' ? ATTENDANCE_ENDPOINTS.clockIn : ATTENDANCE_ENDPOINTS.clockOut, body },
    createdAt: draft.reading.capturedAt,
    state: 'waiting',
    tries: 0,
  };
}

/** Whether a punch may enter the offline queue under the settings, and whether it is still fresh enough to sync. */
export function punchQueueable(
  settings: ConnectMobileSettings,
  capturedAt: string,
  now: string,
): { ok: true } | { ok: false; reason: 'queue_disabled' | 'too_old' } {
  if (!settings.attendance.offlineQueueEnabled || !settings.offline.enabled) return { ok: false, reason: 'queue_disabled' };
  const ageMs = Date.parse(now) - Date.parse(capturedAt);
  if (!Number.isFinite(ageMs) || ageMs > settings.attendance.maxOfflineQueueAgeHours * 3_600_000) {
    return { ok: false, reason: 'too_old' };
  }
  return { ok: true };
}

/** Map a clock-door HTTP answer to a sync outcome: 2xx done, 401/403 auth, 409/422 attention, the rest retry. */
export function punchSendOutcome(status: number, serverReason?: string): SendOutcome {
  if (status >= 200 && status < 300) return { kind: 'ok' };
  if (status === 401 || status === 403) return { kind: 'auth' };
  if (status === 409 || status === 422) {
    return { kind: 'refused', reason: serverReason ?? 'punch_refused', message: serverReason ?? 'punch_refused' };
  }
  return { kind: 'retry' };
}

/** Which central-unit notifications a punch/decision raises under the settings. */
export function attendanceNotifications(
  settings: ConnectMobileSettings,
  event: 'off_site_pending' | 'decision',
): string[] {
  const a = settings.attendance;
  if (!a.enabled || !a.notificationsEnabled || !settings.notifications.centralUnitTopics) return [];
  if (event === 'off_site_pending') return a.notifyApproverOnOffSite ? [ATTENDANCE_NOTIFICATION_KINDS.offSitePending] : [];
  return a.notifyEmployeeOnDecision ? [ATTENDANCE_NOTIFICATION_KINDS.decision] : [];
}

/** Arabic / English labels of the attendance surface (RTL follows the app language). */
export const ATTENDANCE_LABELS = {
  en: {
    title: 'Attendance',
    clockIn: 'Clock in',
    clockOut: 'Clock out',
    onSite: 'On site',
    outOfRange: 'Out of range',
    elsewhere: 'Elsewhere',
    reason: 'Reason for clocking away from the site',
    reasonRequired: 'A reason is required to clock away from the site.',
    pendingApproval: 'Waiting for approval',
    approved: 'Approved',
    rejected: 'Rejected',
    accuracyTooLow: 'GPS reading is not accurate enough. Move to open sky and try again.',
    queuedOffline: 'Saved on the device; it will sync when the connection returns.',
    history: 'My attendance',
    distance: '{{distance}} m from the site (allowed {{radius}} m)',
  },
  ar: {
    title: 'الحضور والانصراف',
    clockIn: 'تسجيل الحضور',
    clockOut: 'تسجيل الانصراف',
    onSite: 'داخل الموقع',
    outOfRange: 'خارج النطاق',
    elsewhere: 'من مكان آخر',
    reason: 'سبب التسجيل من خارج الموقع',
    reasonRequired: 'يلزم ذكر السبب للتسجيل من خارج الموقع.',
    pendingApproval: 'بانتظار الاعتماد',
    approved: 'معتمد',
    rejected: 'مرفوض',
    accuracyTooLow: 'قراءة الموقع غير دقيقة بما يكفي. انتقل إلى مكان مكشوف وحاول مرة أخرى.',
    queuedOffline: 'حُفظ على الجهاز وسيُزامَن عند عودة الاتصال.',
    history: 'سجل حضوري',
    distance: '{{distance}} م من الموقع (المسموح {{radius}} م)',
  },
} as const;
