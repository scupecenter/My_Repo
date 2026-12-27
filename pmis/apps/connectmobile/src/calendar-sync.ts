/**
 * Connect Mobile calendar-sync surface (package 37, 999810).
 *
 * The mobile surface of the one Google/Outlook calendar system, not a
 * second engine: per-person doors under `/me/calendar-sync*` (list,
 * events, OAuth start, sync now, disconnect) plus the admin shared-calendar
 * doors under `/settings/integrations/external/calendar/*` (links, pull,
 * free/busy, test, delete) and the Report Center report. The kind is OFF
 * by default on the server; while off this surface shows the off state and
 * refuses sync/connect on the device, and the server refuses again and
 * re-checks the sealed secret, activation proof and direction on every
 * door. No secret or token ever reaches the device: OAuth client secrets
 * are sealed in Settings, connection tokens stay encrypted server-side,
 * and the request builders below carry no secret field at all. Provider
 * push webhooks (`/integrations/calendar/webhook`) are called only by
 * Google/Microsoft, never by the device.
 */

export const CALENDAR_SYNC_ENDPOINTS = {
  list: '/me/calendar-sync',
  events: '/me/calendar-sync/events',
  auth: (provider: 'google' | 'outlook') => `/me/calendar-sync/auth/${provider}`,
  sync: (id: string) => `/me/calendar-sync/connections/${encodeURIComponent(id)}/sync`,
  disconnect: (id: string) => `/me/calendar-sync/connections/${encodeURIComponent(id)}`,
  links: '/settings/integrations/external/calendar/links',
  pull: '/settings/integrations/external/calendar/pull',
  freeBusy: '/settings/integrations/external/calendar/freebusy',
  testConnection: '/settings/integrations/external/calendar/test-connection',
  deleteAll: '/settings/integrations/external/calendar',
  report: '/reports/ready/calendar_sync/run',
  webhook: '/integrations/calendar/webhook',
} as const;

export const CALENDAR_SYNC_ROUTE_ID = 'calendar-sync';
export const CALENDAR_SYNC_PERMISSION_KEY = 'admin.settings';

export const CALENDAR_SYNC_LABELS = {
  en: {
    title: 'Calendar sync', off: 'Off', on: 'On', google: 'Google Calendar',
    outlook: 'Outlook Calendar', connect: 'Connect', disconnect: 'Disconnect',
    syncNow: 'Sync now', events: 'Upcoming events', report: 'Sync report',
    links: 'Shared links', pull: 'Pull now', testConnection: 'Test connection',
    deleteAll: 'Delete calendar connection',
  },
  ar: {
    title: 'مزامنة التقويم', off: 'مطفأ', on: 'مفعّل', google: 'تقويم Google',
    outlook: 'تقويم Outlook', connect: 'ربط', disconnect: 'قطع الاتصال',
    syncNow: 'مزامنة الآن', events: 'الأحداث القادمة', report: 'تقرير المزامنة',
    links: 'روابط التقويم المشترك', pull: 'سحب الآن', testConnection: 'اختبار الاتصال',
    deleteAll: 'حذف اتصال التقويم',
  },
} as const;

export type CalendarSyncLanguage = keyof typeof CALENDAR_SYNC_LABELS;

/** The one mobile surface descriptor the shell registers: route, permission
 *  and labels in both languages; the builders below are its only requests. */
export const CALENDAR_SYNC_SURFACE = {
  route_id: CALENDAR_SYNC_ROUTE_ID,
  permission_key: CALENDAR_SYNC_PERMISSION_KEY,
  labels: CALENDAR_SYNC_LABELS as Record<CalendarSyncLanguage, Record<string, string>>,
  endpoints: CALENDAR_SYNC_ENDPOINTS,
} as const;

export interface CalendarSyncState {
  enabled: boolean;
  providers: { provider: 'google' | 'outlook'; configured: boolean }[];
  items: { id: string; provider: 'google' | 'outlook'; calendar_id: string; enabled: boolean }[];
}

export interface CalendarSyncRequest {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
}

export type CalendarSyncRefusal = 'calendar_off' | 'provider_not_configured' | 'reason_required';

/** True only when the server kind is enabled; unknown state is OFF. */
export function calendarSyncEnabled(state: CalendarSyncState | null): boolean {
  return state?.enabled === true;
}

export function evaluateCalendarConnect(
  state: CalendarSyncState | null, provider: 'google' | 'outlook',
): { allowed: boolean; refusal?: CalendarSyncRefusal } {
  if (!calendarSyncEnabled(state)) return { allowed: false, refusal: 'calendar_off' };
  if (!state!.providers.some((p) => p.provider === provider && p.configured)) {
    return { allowed: false, refusal: 'provider_not_configured' };
  }
  return { allowed: true };
}

export function buildCalendarConnectRequest(
  state: CalendarSyncState | null, provider: 'google' | 'outlook',
): CalendarSyncRequest {
  const verdict = evaluateCalendarConnect(state, provider);
  if (!verdict.allowed) throw new Error(`calendar connect refused: ${verdict.refusal}`);
  return { method: 'POST', path: CALENDAR_SYNC_ENDPOINTS.auth(provider), body: {} };
}

export function buildCalendarSyncRequest(state: CalendarSyncState | null, connectionId: string): CalendarSyncRequest {
  if (!calendarSyncEnabled(state)) throw new Error('calendar sync refused: calendar_off');
  if (!connectionId.trim()) throw new Error('calendar sync refused: connection_required');
  return { method: 'POST', path: CALENDAR_SYNC_ENDPOINTS.sync(connectionId.trim()), body: {} };
}

export function buildCalendarDisconnectRequest(connectionId: string): CalendarSyncRequest {
  if (!connectionId.trim()) throw new Error('calendar disconnect refused: connection_required');
  return { method: 'DELETE', path: CALENDAR_SYNC_ENDPOINTS.disconnect(connectionId.trim()) };
}

export function buildCalendarEventsRequest(): CalendarSyncRequest {
  return { method: 'GET', path: CALENDAR_SYNC_ENDPOINTS.events };
}

/** Admin shared-calendar pull; reason is audited server-side. */
export function buildCalendarPullRequest(reason: string): CalendarSyncRequest {
  if (reason.trim().length < 3) throw new Error('calendar pull refused: reason_required');
  return { method: 'POST', path: CALENDAR_SYNC_ENDPOINTS.pull, body: { reason: reason.trim() } };
}

export function buildCalendarReportRequest(): CalendarSyncRequest {
  return { method: 'POST', path: CALENDAR_SYNC_ENDPOINTS.report, body: {} };
}

/** Full delete: config, sealed secret, links, connections, channels, outbox. */
export function buildCalendarDeleteRequest(reason: string): CalendarSyncRequest {
  if (reason.trim().length < 3) throw new Error('calendar delete refused: reason_required');
  return { method: 'DELETE', path: CALENDAR_SYNC_ENDPOINTS.deleteAll, body: { reason: reason.trim() } };
}
