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
      if (!i.deleted && canWriteExternal) actions.push({ kind: 'create_external', id: i.id, reason: 'internal event has no external copy' });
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
    if (matchedExternal.has(e.id) || e.deleted) continue;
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
    extendedProperties: { private: { sham_internal_id: e.id } },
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
    id: typeof ext.sham_internal_id === 'string' ? ext.sham_internal_id : String(raw.id ?? ''),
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

/** Provider list endpoint for one calendar, with the stored delta/sync cursor when present. */
export function calendarListUrl(provider: CalendarProvider, calendarId: string, cursor: string | null): string {
  if (provider === 'google') {
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    return cursor ? `${base}?syncToken=${encodeURIComponent(cursor)}&showDeleted=true` : `${base}?showDeleted=true&singleEvents=true`;
  }
  const base = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events/delta`;
  return cursor && cursor.startsWith('https://graph.microsoft.com/') ? cursor : base;
}
