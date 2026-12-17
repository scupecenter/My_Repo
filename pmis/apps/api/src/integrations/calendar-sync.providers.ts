/**
 * N-087 (contract 0.15.1620): the two calendar providers behind the sync. Plain `fetch` (no dependency); the HTTP function is a parameter so a test can answer for
 * the provider. Secrets are never logged: an error carries a short code only, never a body, a token or a header.
 */
export type CalendarProviderName = "google" | "microsoft";
export type Http = (url: string, init: RequestInit) => Promise<Response>;

export interface PushAttendee { email: string; name: string | null; optional: boolean }
export interface PushEvent {
  title: string;
  date: string; // YYYY-MM-DD, an all-day event (a task); a meeting sets starts_at/ends_at instead
  starts_at?: string; // ISO instant, a timed meeting
  ends_at?: string;
  description?: string | null;
  location?: string | null;
  attendees?: PushAttendee[]; // invitees, organizer copy only
  reminder_minutes?: number | null; // null = no reminder; a number = remind that many minutes before
  send_invites?: boolean;
}
export interface PulledEvent {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string; // inclusive
  starts_at: string | null; // ISO instant for a timed event, null for all-day
  ends_at: string | null;
  location: string | null;
  organizer: string | null;
  attendees: number; // how many invitees the outside event carries (names stay outside)
}
export interface Tokens {
  access: string;
  refresh: string | null;
}

/** The name of the calendar the app makes in the person's account. It holds only what the workspace pushed. */
export const APP_CALENDAR_NAME = "My Work";

export class ProviderError extends Error {
  constructor(
    public readonly code: "auth" | "request",
    public readonly http: number | null,
  ) {
    super(code);
  }
}

const TIMEOUT_MS = 15_000;
const fetchHttp: Http = (url, init) => fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
};

async function json(res: Response): Promise<Record<string, unknown>> {
  if (res.status === 401 || res.status === 403) throw new ProviderError("auth", res.status);
  if (!res.ok) throw new ProviderError("request", res.status);
  if (res.status === 204) return {};
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ProviderError("request", res.status);
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

async function tokenCall(http: Http, url: string, form: Record<string, string>): Promise<Tokens> {
  const res = await http(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  // 400 invalid_grant = the person revoked the access: ask to connect again.
  if (res.status === 400 || res.status === 401) throw new ProviderError("auth", res.status);
  const j = await json(res);
  const access = str(j.access_token);
  if (!access) throw new ProviderError("request", res.status);
  return { access, refresh: str(j.refresh_token) || null };
}

export interface CalendarProvider {
  authUrl(clientId: string, redirectUri: string, state: string): string;
  exchange(clientId: string, clientSecret: string, redirectUri: string, code: string): Promise<Tokens>;
  refresh(clientId: string, clientSecret: string, refreshToken: string): Promise<Tokens>;
  /** The id of the app calendar; it is made when `existing` is null or no longer there. */
  ensureCalendar(access: string, existing: string | null): Promise<string>;
  /** Makes (externalId null) or replaces an all-day event. Returns the provider id of the event. */
  upsert(access: string, calendarId: string, externalId: string | null, ev: PushEvent): Promise<string>;
  remove(access: string, calendarId: string, externalId: string): Promise<void>;
  /** The events of the person's own main calendar from `from` to `to` (the app calendar is not included). */
  list(access: string, from: string, to: string): Promise<PulledEvent[]>;
  /** Connection test without a person: the provider's own discovery document answers. Throws ProviderError when it does not. */
  probe(): Promise<void>;
  /** Connection test for a connected person: the access token reads their calendars. Throws ProviderError when it does not. */
  probeAccount(access: string): Promise<void>;
}

const bearer = (access: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${access}`, ...extra });

export function googleProvider(http: Http = fetchHttp): CalendarProvider {
  const API = "https://www.googleapis.com/calendar/v3";
  const body = (ev: PushEvent) => ev.starts_at && ev.ends_at
    ? { summary: ev.title, description: ev.description ?? undefined, location: ev.location ?? undefined,
        start: { dateTime: ev.starts_at }, end: { dateTime: ev.ends_at }, transparency: "opaque",
        attendees: (ev.attendees ?? []).map((a) => ({ email: a.email, displayName: a.name ?? undefined, optional: a.optional })),
        reminders: ev.reminder_minutes === null || ev.reminder_minutes === undefined
          ? { useDefault: false, overrides: [] }
          : { useDefault: false, overrides: [{ method: "popup", minutes: ev.reminder_minutes }, { method: "email", minutes: ev.reminder_minutes }] } }
    : { summary: ev.title, start: { date: ev.date }, end: { date: addDays(ev.date, 1) }, transparency: "transparent" };
  return {
    authUrl: (clientId, redirectUri, state) =>
      "https://accounts.google.com/o/oauth2/v2/auth?" +
      new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: "code", access_type: "offline", prompt: "consent", state,
        scope: "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.events.readonly",
      }).toString(),
    exchange: (clientId, clientSecret, redirectUri, code) =>
      tokenCall(http, "https://oauth2.googleapis.com/token", { grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri }),
    refresh: (clientId, clientSecret, refreshToken) =>
      tokenCall(http, "https://oauth2.googleapis.com/token", { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
    async ensureCalendar(access, existing) {
      if (existing) {
        const r = await http(`${API}/calendars/${encodeURIComponent(existing)}`, { method: "GET", headers: bearer(access) });
        if (r.ok) return existing;
        if (r.status !== 404 && r.status !== 410) await json(r);
      }
      const j = await json(await http(`${API}/calendars`, { method: "POST", headers: bearer(access, { "content-type": "application/json" }), body: JSON.stringify({ summary: APP_CALENDAR_NAME }) }));
      const id = str(j.id);
      if (!id) throw new ProviderError("request", null);
      return id;
    },
    async upsert(access, calendarId, externalId, ev) {
      const cal = encodeURIComponent(calendarId);
      const headers = bearer(access, { "content-type": "application/json" });
      const send = ev.send_invites && (ev.attendees?.length ?? 0) > 0 ? "?sendUpdates=all" : "";
      if (externalId) {
        const r = await http(`${API}/calendars/${cal}/events/${encodeURIComponent(externalId)}${send}`, { method: "PUT", headers, body: JSON.stringify(body(ev)) });
        if (r.ok) return externalId;
        if (r.status !== 404 && r.status !== 410) await json(r);
      }
      const j = await json(await http(`${API}/calendars/${cal}/events${send}`, { method: "POST", headers, body: JSON.stringify(body(ev)) }));
      const id = str(j.id);
      if (!id) throw new ProviderError("request", null);
      return id;
    },
    async remove(access, calendarId, externalId) {
      const r = await http(`${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(externalId)}`, { method: "DELETE", headers: bearer(access) });
      if (r.ok || r.status === 404 || r.status === 410) return;
      await json(r);
    },
    async list(access, from, to) {
      const out: PulledEvent[] = [];
      let page = "";
      for (let i = 0; i < 5; i++) {
        const q = new URLSearchParams({ timeMin: `${from}T00:00:00Z`, timeMax: `${to}T00:00:00Z`, singleEvents: "true", maxResults: "250", orderBy: "startTime" });
        if (page) q.set("pageToken", page);
        const j = await json(await http(`${API}/calendars/primary/events?${q.toString()}`, { method: "GET", headers: bearer(access) }));
        for (const e of (Array.isArray(j.items) ? j.items : []) as Record<string, unknown>[]) {
          if (str(e.status) === "cancelled") continue;
          const s = (e.start ?? {}) as Record<string, unknown>, en = (e.end ?? {}) as Record<string, unknown>;
          const startDay = str(s.date) || str(s.dateTime).slice(0, 10);
          let endDay = str(en.date) || str(en.dateTime).slice(0, 10);
          if (!startDay || !str(e.id)) continue;
          if (str(en.date)) endDay = addDays(endDay, -1); // an all-day end is exclusive
          const org = (e.organizer ?? {}) as Record<string, unknown>;
          out.push({ id: str(e.id), title: str(e.summary) || "(no title)", starts_on: startDay, ends_on: endDay >= startDay ? endDay : startDay,
            starts_at: str(s.dateTime) || null, ends_at: str(en.dateTime) || null, location: str(e.location) || null,
            organizer: str(org.email) || null, attendees: Array.isArray(e.attendees) ? e.attendees.length : 0 });
        }
        page = str(j.nextPageToken);
        if (!page) break;
      }
      return out;
    },
    async probe() {
      await json(await http("https://accounts.google.com/.well-known/openid-configuration", { method: "GET" }));
    },
    async probeAccount(access) {
      await json(await http(`${API}/users/me/calendarList?maxResults=1`, { method: "GET", headers: bearer(access) }));
    },
  };
}

export function microsoftProvider(http: Http = fetchHttp): CalendarProvider {
  const API = "https://graph.microsoft.com/v1.0";
  const TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
  const SCOPE = "offline_access Calendars.ReadWrite";
  const body = (ev: PushEvent) => ev.starts_at && ev.ends_at
    ? { subject: ev.title, isAllDay: false, showAs: "busy",
        body: ev.description ? { contentType: "text", content: ev.description } : undefined,
        location: ev.location ? { displayName: ev.location } : undefined,
        start: { dateTime: ev.starts_at.replace(/\.\d{3}Z$/, "Z"), timeZone: "UTC" }, end: { dateTime: ev.ends_at.replace(/\.\d{3}Z$/, "Z"), timeZone: "UTC" },
        attendees: (ev.attendees ?? []).map((a) => ({ emailAddress: { address: a.email, name: a.name ?? a.email }, type: a.optional ? "optional" : "required" })),
        isReminderOn: ev.reminder_minutes !== null && ev.reminder_minutes !== undefined,
        reminderMinutesBeforeStart: ev.reminder_minutes ?? 0 }
    : { subject: ev.title, isAllDay: true, showAs: "free",
        start: { dateTime: `${ev.date}T00:00:00`, timeZone: "UTC" }, end: { dateTime: `${addDays(ev.date, 1)}T00:00:00`, timeZone: "UTC" } };
  return {
    authUrl: (clientId, redirectUri, state) =>
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?" +
      new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", response_mode: "query", scope: SCOPE, prompt: "select_account", state }).toString(),
    exchange: (clientId, clientSecret, redirectUri, code) =>
      tokenCall(http, TOKEN, { grant_type: "authorization_code", code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, scope: SCOPE }),
    refresh: (clientId, clientSecret, refreshToken) =>
      tokenCall(http, TOKEN, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, scope: SCOPE }),
    async ensureCalendar(access, existing) {
      if (existing) {
        const r = await http(`${API}/me/calendars/${encodeURIComponent(existing)}?$select=id`, { method: "GET", headers: bearer(access) });
        if (r.ok) return existing;
        if (r.status !== 404) await json(r);
      }
      const j = await json(await http(`${API}/me/calendars`, { method: "POST", headers: bearer(access, { "content-type": "application/json" }), body: JSON.stringify({ name: APP_CALENDAR_NAME }) }));
      const id = str(j.id);
      if (!id) throw new ProviderError("request", null);
      return id;
    },
    async upsert(access, calendarId, externalId, ev) {
      const headers = bearer(access, { "content-type": "application/json" });
      if (externalId) {
        const r = await http(`${API}/me/events/${encodeURIComponent(externalId)}`, { method: "PATCH", headers, body: JSON.stringify(body(ev)) });
        if (r.ok) return externalId;
        if (r.status !== 404) await json(r);
      }
      const j = await json(await http(`${API}/me/calendars/${encodeURIComponent(calendarId)}/events`, { method: "POST", headers, body: JSON.stringify(body(ev)) }));
      const id = str(j.id);
      if (!id) throw new ProviderError("request", null);
      return id;
    },
    async remove(access, _calendarId, externalId) {
      const r = await http(`${API}/me/events/${encodeURIComponent(externalId)}`, { method: "DELETE", headers: bearer(access) });
      if (r.ok || r.status === 404) return;
      await json(r);
    },
    async list(access, from, to) {
      const out: PulledEvent[] = [];
      let url: string | null = `${API}/me/calendarView?` + new URLSearchParams({ startDateTime: `${from}T00:00:00Z`, endDateTime: `${to}T00:00:00Z`, $top: "250", $select: "id,subject,start,end,isAllDay,isCancelled,location,organizer,attendees" }).toString();
      for (let i = 0; i < 5 && url; i++) {
        const j = await json(await http(url, { method: "GET", headers: bearer(access, { prefer: 'outlook.timezone="UTC"' }) }));
        for (const e of (Array.isArray(j.value) ? j.value : []) as Record<string, unknown>[]) {
          if (e.isCancelled === true) continue;
          const s = (e.start ?? {}) as Record<string, unknown>, en = (e.end ?? {}) as Record<string, unknown>;
          const startDay = str(s.dateTime).slice(0, 10);
          let endDay = str(en.dateTime).slice(0, 10);
          if (!startDay || !str(e.id)) continue;
          if (e.isAllDay === true || str(en.dateTime).slice(11, 19) === "00:00:00") endDay = addDays(endDay, -1); // an end at midnight belongs to the day before
          const loc = (e.location ?? {}) as Record<string, unknown>, org = ((e.organizer ?? {}) as Record<string, unknown>).emailAddress as Record<string, unknown> | undefined;
          out.push({ id: str(e.id), title: str(e.subject) || "(no title)", starts_on: startDay, ends_on: endDay >= startDay ? endDay : startDay,
            starts_at: e.isAllDay === true ? null : (str(s.dateTime) ? `${str(s.dateTime).slice(0, 19)}Z` : null),
            ends_at: e.isAllDay === true ? null : (str(en.dateTime) ? `${str(en.dateTime).slice(0, 19)}Z` : null),
            location: str(loc.displayName) || null, organizer: str(org?.address) || null,
            attendees: Array.isArray(e.attendees) ? e.attendees.length : 0 });
        }
        const next = str(j["@odata.nextLink"]);
        url = next.startsWith("https://graph.microsoft.com/") ? next : null;
      }
      return out;
    },
    async probe() {
      await json(await http("https://login.microsoftonline.com/common/v2.0/.well-known/openid-configuration", { method: "GET" }));
    },
    async probeAccount(access) {
      await json(await http(`${API}/me/calendars?$top=1&$select=id`, { method: "GET", headers: bearer(access) }));
    },
  };
}

export function providerFor(name: CalendarProviderName, http?: Http): CalendarProvider {
  return name === "google" ? googleProvider(http) : microsoftProvider(http);
}
