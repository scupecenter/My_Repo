/**
 * Two-way calendar sync engine (point 25): Google Calendar and Outlook
 * (Microsoft Graph) beside the internal calendar feed. The admin links the
 * account in Settings (OAuth, tokens sealed in the secret vault and refreshed
 * automatically), picks calendars and direction, and activates; this module is
 * the provider protocol and the conflict rules the sync job runs:
 * - one canonical event shape mapped to/from Google and Graph payloads,
 * - a deterministic sync plan (create / update / delete / noop) per direction,
 * - conflict resolution: the newer updated_at wins, a delete tombstone wins
 *   over an older edit, equal stamps keep the internal copy (no flap),
 * - OAuth token-refresh request building for both providers.
 * Pure and unit-tested; the job supplies rows and applies the plan.
 */
export type CalendarProvider = 'google' | 'outlook';
export type SyncDirection = 'two_way' | 'to_external' | 'from_external';

export interface CanonicalEvent {
  /** Stable internal id (also the external extended-property / transaction id). */
  id: string;
  externalId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  attendees: string[];
  updatedAt: string;
  deleted: boolean;
  etag: string | null;
}

export interface SyncAction {
  kind: 'create_external' | 'update_external' | 'delete_external' | 'create_internal' | 'update_internal' | 'delete_internal' | 'noop';
  id: string;
  reason: string;
}

const ms = (iso: string): number => {
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
};

/** Which side wins one event present on both sides. */
export function resolveConflict(internal: CanonicalEvent, external: CanonicalEvent): 'internal' | 'external' | 'same' {
  const a = ms(internal.updatedAt);
  const b = ms(external.updatedAt);
  if (internal.deleted && !external.deleted) return a >= b ? 'internal' : 'external';
  if (external.deleted && !internal.deleted) return b >= a ? 'external' : 'internal';
  if (a === b) return 'same';
  return a > b ? 'internal' : 'external';
}

/**
 * The full sync plan for one calendar pair. Matching is by externalId first,
 * then by the internal id carried in the external event. Direction gates which
 * actions may be emitted; a one-way sync never writes back to the source.
 */
export function planCalendarSync(
  internal: CanonicalEvent[],
  external: CanonicalEvent[],
  direction: SyncDirection,
): SyncAction[] {
  const actions: SyncAction[] = [];
  const extByExternalId = new Map<string, CanonicalEvent>();
  const extByInternalId = new Map<string, CanonicalEvent>();
  for (const e of external) {
    if (e.externalId) extByExternalId.set(e.externalId, e);
    extByInternalId.set(e.id, e);
  }
  const matchedExternal = new Set<string>();
  const canWriteExternal = direction !== 'from_external';
  const canWriteInternal = direction !== 'to_external';
  for (const i of internal) {
    const e = (i.externalId ? extByExternalId.get(i.externalId) : undefined) ?? extByInternalId.get(i.id);
    if (!e) {
      if (i.deleted) {
        // Cancelled internally and already absent externally: delete the
        // external copy/link, never resurrect it.
        if (i.externalId && canWriteExternal) actions.push({ kind: 'delete_external', id: i.id, reason: 'internal delete has no external copy left' });
      } else if (i.externalId && canWriteInternal) {
        // Was linked, now absent from the provider list: the external copy
        // was deleted, so the delete propagates to the internal meeting.
        actions.push({ kind: 'delete_internal', id: i.id, reason: 'linked external event was deleted' });
      } else if (canWriteExternal) {
        actions.push({ kind: 'create_external', id: i.id, reason: 'internal event has no external copy' });
      }
      continue;
    }
    matchedExternal.add(e.id);
    const winner = resolveConflict(i, e);
    if (winner === 'same') {
      actions.push({ kind: 'noop', id: i.id, reason: 'both copies carry the same update stamp' });
    } else if (winner === 'internal') {
      if (!canWriteExternal) actions.push({ kind: 'noop', id: i.id, reason: 'direction forbids writing to the external calendar' });
      else if (i.deleted) actions.push({ kind: 'delete_external', id: i.id, reason: 'internal delete is newer' });
      else actions.push({ kind: 'update_external', id: i.id, reason: 'internal edit is newer' });
    } else if (!canWriteInternal) {
      actions.push({ kind: 'noop', id: i.id, reason: 'direction forbids writing to the internal calendar' });
    } else if (e.deleted) {
      actions.push({ kind: 'delete_internal', id: i.id, reason: 'external delete is newer' });
    } else {
      actions.push({ kind: 'update_internal', id: i.id, reason: 'external edit is newer' });
    }
  }
  for (const e of external) {
    if (matchedExternal.has(e.id)) continue;
    if (e.deleted) {
      // A deleted external event with no internal copy creates nothing; if it
      // still carries our internal id, the internal copy is gone too, so the
      // tombstone itself is cleaned up on the provider.
      if (e.externalId && e.id !== e.externalId && canWriteExternal) {
        actions.push({ kind: 'delete_external', id: e.id, reason: 'external tombstone has no internal copy' });
      }
      continue;
    }
    if (e.externalId && e.id !== e.externalId) {
      // Carries our internal id but no internal meeting/link exists: the
      // meeting was hard-deleted internally, so delete the orphan instead of
      // resurrecting the meeting from the provider copy.
      if (canWriteExternal) actions.push({ kind: 'delete_external', id: e.id, reason: 'internal meeting was deleted; external copy is an orphan' });
      continue;
    }
    if (canWriteInternal) actions.push({ kind: 'create_internal', id: e.id, reason: 'external event has no internal copy' });
  }
  return actions;
}

/** Canonical -> Google Calendar event resource. */
export function toGoogleEvent(e: CanonicalEvent): Record<string, unknown> {
  const day = (iso: string): string => iso.slice(0, 10);
  return {
    summary: e.title,
    ...(e.description ? { description: e.description } : {}),
    ...(e.location ? { location: e.location } : {}),
    start: e.allDay ? { date: day(e.startsAt) } : { dateTime: e.startsAt },
    end: e.allDay ? { date: day(e.endsAt) } : { dateTime: e.endsAt },
    attendees: e.attendees.map((email) => ({ email })),
    extendedProperties: { private: { internal_id: e.id } },
  };
}

/** Google Calendar event resource -> canonical. */
export function fromGoogleEvent(raw: Record<string, unknown>): CanonicalEvent {
  const start = (raw.start ?? {}) as Record<string, unknown>;
  const end = (raw.end ?? {}) as Record<string, unknown>;
  const ext = ((raw.extendedProperties as Record<string, unknown> | undefined)?.private ?? {}) as Record<string, unknown>;
  const attendees = Array.isArray(raw.attendees)
    ? raw.attendees.map((a) => String((a as Record<string, unknown>).email ?? '')).filter(Boolean)
    : [];
  return {
    id: typeof ext.internal_id === 'string' ? ext.internal_id : String(raw.id ?? ''),
    externalId: typeof raw.id === 'string' ? raw.id : null,
    title: typeof raw.summary === 'string' ? raw.summary : '',
    description: typeof raw.description === 'string' ? raw.description : null,
    location: typeof raw.location === 'string' ? raw.location : null,
    startsAt: String(start.dateTime ?? start.date ?? ''),
    endsAt: String(end.dateTime ?? end.date ?? ''),
    allDay: typeof start.date === 'string',
    attendees,
    updatedAt: typeof raw.updated === 'string' ? raw.updated : '',
    deleted: raw.status === 'cancelled',
    etag: typeof raw.etag === 'string' ? raw.etag : null,
  };
}

/** Canonical -> Microsoft Graph event resource. */
export function toOutlookEvent(e: CanonicalEvent): Record<string, unknown> {
  return {
    subject: e.title,
    ...(e.description ? { body: { contentType: 'text', content: e.description } } : {}),
    ...(e.location ? { location: { displayName: e.location } } : {}),
    start: { dateTime: e.startsAt.replace(/Z$/, ''), timeZone: 'UTC' },
    end: { dateTime: e.endsAt.replace(/Z$/, ''), timeZone: 'UTC' },
    isAllDay: e.allDay,
    attendees: e.attendees.map((address) => ({ emailAddress: { address }, type: 'required' })),
    transactionId: e.id,
  };
}

/** Microsoft Graph event resource -> canonical. */
export function fromOutlookEvent(raw: Record<string, unknown>): CanonicalEvent {
  const start = (raw.start ?? {}) as Record<string, unknown>;
  const end = (raw.end ?? {}) as Record<string, unknown>;
  const body = (raw.body ?? {}) as Record<string, unknown>;
  const location = (raw.location ?? {}) as Record<string, unknown>;
  const attendees = Array.isArray(raw.attendees)
    ? raw.attendees
        .map((a) => String(((a as Record<string, unknown>).emailAddress as Record<string, unknown> | undefined)?.address ?? ''))
        .filter(Boolean)
    : [];
  return {
    id: typeof raw.transactionId === 'string' ? raw.transactionId : String(raw.id ?? ''),
    externalId: typeof raw.id === 'string' ? raw.id : null,
    title: typeof raw.subject === 'string' ? raw.subject : '',
    description: typeof body.content === 'string' ? body.content : null,
    location: typeof location.displayName === 'string' ? location.displayName : null,
    startsAt: String(start.dateTime ?? ''),
    endsAt: String(end.dateTime ?? ''),
    allDay: raw.isAllDay === true,
    attendees,
    updatedAt: typeof raw.lastModifiedDateTime === 'string' ? raw.lastModifiedDateTime : '',
    deleted: raw.isCancelled === true,
    etag: typeof raw['@odata.etag'] === 'string' ? (raw['@odata.etag'] as string) : null,
  };
}

/** OAuth refresh-token exchange request for the linked account (automatic token renewal). */
export function buildTokenRefreshRequest(
  provider: CalendarProvider,
  input: { clientId: string; clientSecret: string; refreshToken: string; tenant?: string },
): { url: string; headers: Record<string, string>; body: string } {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: input.clientId,
    client_secret: input.clientSecret,
    refresh_token: input.refreshToken,
  });
  const url =
    provider === 'google'
      ? 'https://oauth2.googleapis.com/token'
      : `https://login.microsoftonline.com/${encodeURIComponent(input.tenant || 'common')}/oauth2/v2.0/token`;
  return { url, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() };
}

/** Integration kinds for the two calendar providers (migration 99990). */
export type CalendarKind = 'google_calendar' | 'outlook_calendar';
export const CALENDAR_KINDS: readonly CalendarKind[] = ['google_calendar', 'outlook_calendar'];
export const calendarProviderOf = (kind: CalendarKind): CalendarProvider =>
  (kind === 'google_calendar' ? 'google' : 'outlook');

export interface CalendarSyncConfig {
  client_id?: string;
  tenant_id?: string;
  account_email?: string;
  /** Calendars the admin picked from the provider list; sync runs per selected calendar. */
  calendar_ids?: string[];
  direction?: SyncDirection;
  sync_enabled?: boolean;
  sync_interval_minutes?: number;
  sync_window_past_days?: number;
  sync_window_future_days?: number;
  sync_max_events?: number;
  timezone?: string;
  oauth_redirect_uri?: string;
  send_updates?: 'all' | 'externalOnly' | 'none';
}

const calStr = (v: unknown): string | undefined =>
  (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const calNum = (v: unknown, min: number, max: number, fallback: number): number =>
  (typeof v === 'number' && v >= min && v <= max ? Math.trunc(v) : fallback);

export function calendarSyncConfig(raw: Record<string, unknown>): CalendarSyncConfig {
  return {
    client_id: calStr(raw.client_id),
    tenant_id: calStr(raw.tenant_id),
    account_email: calStr(raw.account_email),
    calendar_ids: Array.isArray(raw.calendar_ids)
      ? [...new Set(raw.calendar_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim()))].slice(0, 50)
      : undefined,
    direction: (['two_way', 'to_external', 'from_external'].includes(String(raw.direction))
      ? raw.direction
      : raw.direction === 'inbound' ? 'from_external'
        : raw.direction === 'outbound' ? 'to_external' : 'two_way') as SyncDirection,
    sync_enabled: raw.sync_enabled === true,
    sync_interval_minutes: calNum(raw.sync_interval_minutes, 5, 1440, 60),
    sync_window_past_days: calNum(raw.sync_window_past_days, 0, 365, 30),
    sync_window_future_days: calNum(raw.sync_window_future_days, 1, 730, 180),
    sync_max_events: calNum(raw.sync_max_events, 1, 2500, 500),
    timezone: calStr(raw.timezone) ?? 'UTC',
    oauth_redirect_uri: calStr(raw.oauth_redirect_uri),
    send_updates: (['all', 'externalOnly', 'none'].includes(String(raw.send_updates))
      ? raw.send_updates : 'all') as CalendarSyncConfig['send_updates'],
  };
}

export interface CalendarSecretEnvelope {
  client_secret?: string;
  refresh_token?: string;
}

/** The sealed secret is one JSON envelope {client_secret, refresh_token}; a bare string is the client secret. */
export function parseCalendarSecret(raw: string | null): CalendarSecretEnvelope {
  if (!raw) return {};
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) return {};
  if (!trimmed.startsWith('{')) return { client_secret: trimmed };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const o = parsed as Record<string, unknown>;
    return {
      client_secret: typeof o.client_secret === 'string' && o.client_secret ? o.client_secret : undefined,
      refresh_token: typeof o.refresh_token === 'string' && o.refresh_token ? o.refresh_token : undefined,
    };
  } catch {
    return {};
  }
}

/** Every value an admin must enter before the kind can be enabled; empty means ready to activate. */
export function calendarMissingConfig(
  kind: CalendarKind, cfg: CalendarSyncConfig, secret: CalendarSecretEnvelope,
): string[] {
  const missing: string[] = [];
  if (kind === 'outlook_calendar' && !cfg.tenant_id) missing.push('tenant_id');
  if (!cfg.client_id) missing.push('client_id');
  if (!secret.client_secret) missing.push('secret.client_secret');
  if (!secret.refresh_token) missing.push('secret.refresh_token');
  if (!cfg.calendar_ids || cfg.calendar_ids.length === 0) missing.push('calendar_ids');
  return missing;
}

export function calendarScopes(provider: CalendarProvider): string {
  return provider === 'google'
    ? 'https://www.googleapis.com/auth/calendar offline_access openid email'
    : 'https://graph.microsoft.com/Calendars.ReadWrite offline_access openid profile email';
}

/** Interactive account linking: the authorize URL an admin opens once from the settings screen. */
export function calendarAuthorizeUrl(
  provider: CalendarProvider, cfg: CalendarSyncConfig, state: string,
): string {
  if (provider === 'google') {
    const params = new URLSearchParams({
      client_id: cfg.client_id ?? '',
      response_type: 'code',
      redirect_uri: cfg.oauth_redirect_uri ?? '',
      scope: calendarScopes(provider),
      access_type: 'offline',
      prompt: 'consent',
      state,
      ...(cfg.account_email ? { login_hint: cfg.account_email } : {}),
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const params = new URLSearchParams({
    client_id: cfg.client_id ?? '',
    response_type: 'code',
    redirect_uri: cfg.oauth_redirect_uri ?? '',
    response_mode: 'query',
    scope: calendarScopes(provider),
    state,
    ...(cfg.account_email ? { login_hint: cfg.account_email } : {}),
  });
  return `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant_id || 'common')}/oauth2/v2.0/authorize?${params.toString()}`;
}

/** Authorization-code exchange request for the OAuth callback (refresh token sealed afterwards). */
export function calendarCodeExchangeRequest(
  provider: CalendarProvider, cfg: CalendarSyncConfig, secret: CalendarSecretEnvelope, code: string,
): { url: string; headers: Record<string, string>; body: string } {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: cfg.client_id ?? '',
    client_secret: secret.client_secret ?? '',
    code,
    redirect_uri: cfg.oauth_redirect_uri ?? '',
  });
  if (provider === 'outlook') form.set('scope', calendarScopes(provider));
  return {
    url: provider === 'google'
      ? 'https://oauth2.googleapis.com/token'
      : `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant_id || 'common')}/oauth2/v2.0/token`,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  };
}

/** Provider calendar list endpoint, for the admin to pick calendars from the screen. */
export function calendarListCalendarsUrl(provider: CalendarProvider): string {
  return provider === 'google'
    ? 'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250'
    : 'https://graph.microsoft.com/v1.0/me/calendars?$top=200';
}

export interface ProviderCalendar {
  id: string;
  name: string;
  primary: boolean;
  can_edit: boolean;
  selected: boolean;
}

export function mapProviderCalendar(
  provider: CalendarProvider, raw: Record<string, unknown>, selected: string[] | undefined,
): ProviderCalendar {
  const id = String(raw.id ?? '');
  return {
    id,
    name: String(provider === 'google' ? (raw.summary ?? '') : (raw.name ?? '')),
    primary: provider === 'google' ? raw.primary === true : raw.isDefaultCalendar === true,
    can_edit: provider === 'google'
      ? ['owner', 'writer'].includes(String(raw.accessRole ?? ''))
      : raw.canEdit !== false,
    selected: (selected ?? []).includes(id),
  };
}

/** Windowed full list for one calendar: the sync pass reads the configured past/future window. */
export function calendarWindowListUrl(
  provider: CalendarProvider, calendarId: string, fromIso: string, toIso: string, pageToken?: string,
): string {
  if (provider === 'google') {
    const params = new URLSearchParams({
      timeMin: fromIso, timeMax: toIso, singleEvents: 'true', showDeleted: 'true',
      maxResults: '250', orderBy: 'startTime',
      ...(pageToken ? { pageToken } : {}),
    });
    return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`;
  }
  if (pageToken && pageToken.startsWith('https://graph.microsoft.com/')) return pageToken;
  const params = new URLSearchParams({
    startDateTime: fromIso, endDateTime: toIso, $top: '100',
    $select: 'id,subject,body,location,start,end,isAllDay,attendees,lastModifiedDateTime,isCancelled,transactionId',
  });
  return `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/calendarView?${params.toString()}`;
}

/** One event endpoint for create (no id) or update/delete (with id). */
export function calendarEventUrl(
  provider: CalendarProvider, calendarId: string, externalId?: string, sendUpdates?: string,
): string {
  if (provider === 'google') {
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    const suffix = externalId ? `/${encodeURIComponent(externalId)}` : '';
    return `${base}${suffix}?sendUpdates=${encodeURIComponent(sendUpdates ?? 'all')}`;
  }
  const base = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events`;
  return externalId ? `${base}/${encodeURIComponent(externalId)}` : base;
}

/**
 * Loop prevention: when the internal meeting has not changed since the last
 * sync and the external stamp is the one already recorded, the internal copy
 * carries the external stamp, so the plan is a noop instead of pushing the
 * just-applied external edit straight back.
 */
export function effectiveInternalStamp(input: {
  meeting_updated_at: string;
  link_synced_at: string | null;
  link_external_updated_at: string | null;
  external_updated_at: string;
}): string {
  if (input.link_synced_at && input.link_external_updated_at
    && input.link_external_updated_at === input.external_updated_at
    && ms(input.meeting_updated_at) <= ms(input.link_synced_at) + 1000) {
    return input.external_updated_at;
  }
  return input.meeting_updated_at;
}
