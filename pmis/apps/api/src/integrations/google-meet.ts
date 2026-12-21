type Json = Record<string, unknown>;

/**
 * Google Meet real meeting creation (PLAN14-11, inside #4054 Connect framework).
 * Activation only: the admin enters client_id + calendar_id (+ organizer email,
 * timezone, send_updates) in Settings and the sealed secret envelope
 * {"client_secret","refresh_token"}; nothing here is a manual join link.
 * A meeting exists only when Google Calendar API returns a conference:
 * events.insert?conferenceDataVersion=1 with conferenceData.createRequest
 * (conferenceSolutionKey.type = 'hangoutsMeet'). Fixed Google hosts only
 * (never a free URL), so the pinned-HTTPS transport cannot be pointed elsewhere.
 */
export const GOOGLE_MEET_HOSTS = {
  token: 'https://oauth2.googleapis.com/token',
  calendar: 'https://www.googleapis.com/calendar/v3',
} as const;

/** What Meet activation still needs; empty means the admin only flips the toggle. */
export function googleMeetMissing(config: Json, env: Json): string[] {
  const missing: string[] = [];
  if (typeof config.client_id !== 'string' || !config.client_id) missing.push('client_id');
  if (typeof config.calendar_id !== 'string' || !config.calendar_id) missing.push('calendar_id');
  if (typeof env.client_secret !== 'string' || !env.client_secret) missing.push('client_secret');
  if (typeof env.refresh_token !== 'string' || !env.refresh_token) missing.push('refresh_token');
  return missing;
}

/** OAuth refresh-token exchange body (form-encoded); secrets travel only to the fixed token host. */
export function googleMeetTokenBody(config: Json, env: Json): string {
  return new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: String(config.client_id ?? ''),
    client_secret: String(env.client_secret ?? ''),
    refresh_token: String(env.refresh_token ?? ''),
  }).toString();
}

export function googleMeetCalendarPath(config: Json, eventId?: string): string {
  const cal = encodeURIComponent(String(config.calendar_id ?? 'primary'));
  const base = `${GOOGLE_MEET_HOSTS.calendar}/calendars/${cal}/events`;
  return eventId ? `${base}/${encodeURIComponent(eventId)}` : base;
}

export function googleMeetSendUpdates(config: Json): string {
  return ['all', 'externalOnly', 'none'].includes(String(config.send_updates))
    ? String(config.send_updates) : 'all';
}

/**
 * The Calendar event for a Connect meeting, with a real Meet conference request.
 * requestId is the Connect meeting id: Google dedups a retried insert with the
 * same requestId instead of minting a second Meet space.
 */
export function buildGoogleMeetEvent(config: Json, meeting: Json, participants: Json[]): Json {
  const tz = typeof config.timezone === 'string' && config.timezone ? config.timezone : 'UTC';
  const attendees = participants
    .filter((p) => typeof p.email === 'string' && p.email.includes('@') && p.role !== 'organizer')
    .map((p) => ({ email: p.email as string, optional: p.role === 'optional' }));
  return {
    summary: String(meeting.title ?? 'Meeting'),
    description: String(meeting.body ?? ''),
    start: { dateTime: String(meeting.starts_at ?? ''), timeZone: tz },
    end: { dateTime: String(meeting.ends_at ?? ''), timeZone: tz },
    location: typeof meeting.location === 'string' && meeting.location ? meeting.location : undefined,
    attendees,
    conferenceData: {
      createRequest: {
        requestId: String(meeting.id ?? ''),
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    },
  };
}

/**
 * The created Meet link + ids from a Calendar event response, or null when
 * Google returned no conference (a clear failure, never a fabricated link).
 */
export function parseGoogleMeetEvent(event: Json): { event_id: string; meet_code: string | null; join_url: string } | null {
  const conf = (event.conferenceData as Json | undefined) ?? {};
  const points = Array.isArray(conf.entryPoints) ? (conf.entryPoints as Json[]) : [];
  const video = points.find((p) => p.entryPointType === 'video' && typeof p.uri === 'string');
  const joinUrl = typeof event.hangoutLink === 'string' && event.hangoutLink
    ? event.hangoutLink
    : (video && typeof video.uri === 'string' ? video.uri : '');
  if (!joinUrl.startsWith('https://meet.google.com/')) return null;
  const conferenceId = typeof conf.conferenceId === 'string' && conf.conferenceId ? conf.conferenceId : null;
  return {
    event_id: typeof event.id === 'string' ? event.id : '',
    meet_code: conferenceId,
    join_url: joinUrl,
  };
}
