/**
 * N-087 (contract 0.15.1620): the two calendar providers behind the sync. Plain `fetch` (no dependency); the HTTP function is a parameter so a test can answer for
 * the provider. Secrets are never logged: an error carries a short code only, never a body, a token or a header.
 */
export type CalendarProviderName = "google" | "microsoft";
export type Http = (url: string, init: RequestInit) => Promise<Response>;

export interface PushEvent {
  title: string;
  date: string; // YYYY-MM-DD, an all-day event
}
export interface PulledEvent {
  id: string;
  title: string;
  starts_on: string;
  ends_on: string; // inclusive
}
export interface Tokens {
  access: string;
  refresh: string | null;
}

/** The name of the calendar the app makes in the person's account. It holds only what the workspace pushed. */
export const APP_CALENDAR_NAME = "GSDN My Work";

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
}

const bearer = (access: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${access}`, ...extra });

export function googleProvider(http: Http = fetchHttp): CalendarProvider {
  const API = "https://www.googleapis.com/calendar/v3";
  const body = (ev: PushEvent) => ({ summary: ev.title, start: { date: ev.date }, end: { date: addDays(ev.date, 1) }, transparency: "transparent" });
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
      if (externalId) {
        const r = await http(`${API}/calendars/${cal}/events/${encodeURIComponent(externalId)}`, { method: "PUT", headers, body: JSON.stringify(body(ev)) });
        if (r.ok) return externalId;
        if (r.status !== 404 && r.status !== 410) await json(r);
      }
      const j = await json(await http(`${API}/calendars/${cal}/events`, { method: "POST", headers, body: JSON.stringify(body(ev)) }));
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
          out.push({ id: str(e.id), title: str(e.summary) || "(no title)", starts_on: startDay, ends_on: endDay >= startDay ? endDay : startDay });
        }
        page = str(j.nextPageToken);
        if (!page) break;
      }
      return out;
    },
  };
}

export function microsoftProvider(http: Http = fetchHttp): CalendarProvider {
  const API = "https://graph.microsoft.com/v1.0";
  const TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
  const SCOPE = "offline_access Calendars.ReadWrite";
  const body = (ev: PushEvent) => ({
    subject: ev.title, isAllDay: true, showAs: "free",
    start: { dateTime: `${ev.date}T00:00:00`, timeZone: "UTC" }, end: { dateTime: `${addDays(ev.date, 1)}T00:00:00`, timeZone: "UTC" },
  });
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
      let url: string | null = `${API}/me/calendarView?` + new URLSearchParams({ startDateTime: `${from}T00:00:00Z`, endDateTime: `${to}T00:00:00Z`, $top: "250", $select: "id,subject,start,end,isAllDay,isCancelled" }).toString();
      for (let i = 0; i < 5 && url; i++) {
        const j = await json(await http(url, { method: "GET", headers: bearer(access, { prefer: 'outlook.timezone="UTC"' }) }));
        for (const e of (Array.isArray(j.value) ? j.value : []) as Record<string, unknown>[]) {
          if (e.isCancelled === true) continue;
          const s = (e.start ?? {}) as Record<string, unknown>, en = (e.end ?? {}) as Record<string, unknown>;
          const startDay = str(s.dateTime).slice(0, 10);
          let endDay = str(en.dateTime).slice(0, 10);
          if (!startDay || !str(e.id)) continue;
          if (e.isAllDay === true || str(en.dateTime).slice(11, 19) === "00:00:00") endDay = addDays(endDay, -1); // an end at midnight belongs to the day before
          out.push({ id: str(e.id), title: str(e.subject) || "(no title)", starts_on: startDay, ends_on: endDay >= startDay ? endDay : startDay });
        }
        const next = str(j["@odata.nextLink"]);
        url = next.startsWith("https://graph.microsoft.com/") ? next : null;
      }
      return out;
    },
  };
}

export function providerFor(name: CalendarProviderName, http?: Http): CalendarProvider {
  return name === "google" ? googleProvider(http) : microsoftProvider(http);
}
