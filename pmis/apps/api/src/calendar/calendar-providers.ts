import { createHash, randomBytes } from 'node:crypto';
import type { CalendarOAuthClient } from '../config/config';

/** Two-way calendar sync (FT-17, contract 0.15.4252): the Google Calendar and Outlook Calendar REST clients, and the pure planning. */

export interface SyncTask {
  id: string;
  site_code: string;
  task_code: string;
  name_en: string;
  stage_code: string;
  state: string;
  planned_date: string | null; // YYYY-MM-DD
  updated_at: string; // ISO
}

export interface SyncLink {
  task_id: string;
  external_event_id: string;
  external_updated_at: string | null;
  local_updated_at: string | null;
}

export interface ExternalEvent {
  external_id: string;
  task_id: string | null;
  date: string | null; // YYYY-MM-DD, null when the event was deleted
  updated_at: string | null;
  deleted: boolean;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type FetchImpl = typeof fetch;
const TIMEOUT_MS = 15_000;

async function callJson(f: FetchImpl, url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await f(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  } catch (e) {
    throw new ProviderError(e instanceof Error && e.name === 'TimeoutError' ? `${what}: the provider did not answer` : `${what}: could not reach the provider`, null, true);
  }
  if (res.status === 401) throw new ProviderError(`${what}: unauthorized`, 401, false);
  if (res.status === 429) throw new ProviderError(`${what}: rate limited`, 429, true);
  if (res.status < 200 || res.status >= 300) throw new ProviderError(`${what}: HTTP ${res.status}`, res.status, res.status >= 500);
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function summaryOf(t: SyncTask): string {
  return `${t.site_code} ${t.name_en}`.slice(0, 200);
}

function descriptionOf(t: SyncTask): string {
  return `${t.task_code} | ${t.stage_code} | ${t.state}`;
}

/** The all-day event body for a task (Google Calendar API v3). The task id rides in extendedProperties, so only our events are ever read back. */
export function toGoogleEvent(t: SyncTask): Record<string, unknown> {
  return {
    summary: summaryOf(t),
    description: descriptionOf(t),
    start: { date: t.planned_date },
    end: { date: nextDay(t.planned_date as string) },
    extendedProperties: { private: { pmis_task_id: t.id } },
  };
}

export function fromGoogleEvent(ev: Record<string, unknown>): ExternalEvent | null {
  const id = ev.id;
  if (typeof id !== 'string' || id === '') return null;
  const props = (ev.extendedProperties as { private?: Record<string, unknown> } | undefined)?.private;
  const taskId = typeof props?.pmis_task_id === 'string' ? (props.pmis_task_id as string) : null;
  if (!taskId) return null; // never touch an event the sync did not create
  const deleted = ev.status === 'cancelled';
  const start = ev.start as { date?: unknown } | undefined;
  const date = !deleted && typeof start?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(start.date) ? start.date : null;
  return { external_id: id, task_id: taskId, date, updated_at: typeof ev.updated === 'string' ? ev.updated : null, deleted };
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
const prevDay = (iso: string): string => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const clip = (t: unknown): string => (typeof t === 'string' && t.trim() !== '' ? t.trim().slice(0, 200) : '(no title)');

/** A Google event of the person's own, for the read only overlay. Our own copies (they carry the task marker) and cancelled events are left out. */
export function upcomingFromGoogle(ev: Record<string, unknown>): UpcomingEvent | null {
  if (typeof ev.id !== 'string' || ev.id === '' || ev.status === 'cancelled') return null;
  const props = (ev.extendedProperties as { private?: Record<string, unknown> } | undefined)?.private;
  if (typeof props?.pmis_task_id === 'string') return null;
  const st = ev.start as { date?: unknown; dateTime?: unknown } | undefined;
  const en = ev.end as { date?: unknown; dateTime?: unknown } | undefined;
  const a = typeof st?.date === 'string' ? st.date : typeof st?.dateTime === 'string' ? st.dateTime : '';
  if (!DAY.test(a)) return null;
  const starts = a.slice(0, 10);
  let ends = starts;
  if (typeof en?.date === 'string' && DAY.test(en.date)) ends = prevDay(en.date.slice(0, 10)); // an all-day end is exclusive
  else if (typeof en?.dateTime === 'string' && DAY.test(en.dateTime)) ends = en.dateTime.slice(0, 10);
  if (ends < starts) ends = starts;
  return { id: ev.id, title: clip(ev.summary), starts_on: starts, ends_on: ends };
}

/** An Outlook event of the person's own, for the read only overlay (times asked in UTC). Our own copies are left out. */
export function upcomingFromOutlook(ev: Record<string, unknown>): UpcomingEvent | null {
  if (typeof ev.id !== 'string' || ev.id === '' || ev.isCancelled === true) return null;
  const props = ev.singleValueExtendedProperties as { id?: unknown; value?: unknown }[] | undefined;
  if (Array.isArray(props) && props.some((p) => p.id === OUTLOOK_TASK_PROP && typeof p.value === 'string')) return null;
  const st = ev.start as { dateTime?: unknown } | undefined;
  const en = ev.end as { dateTime?: unknown } | undefined;
  if (typeof st?.dateTime !== 'string' || !DAY.test(st.dateTime)) return null;
  const starts = st.dateTime.slice(0, 10);
  let ends = starts;
  if (typeof en?.dateTime === 'string' && DAY.test(en.dateTime)) {
    ends = en.dateTime.slice(0, 10);
    if (ev.isAllDay === true || en.dateTime.slice(11, 19) === '00:00:00') ends = prevDay(ends); // an end at midnight is exclusive
  }
  if (ends < starts) ends = starts;
  return { id: ev.id, title: clip(ev.subject), starts_on: starts, ends_on: ends };
}

const OUTLOOK_TASK_PROP = 'String {7b5e2c11-4252-4d17-8000-000000000001} Name pmis_task_id';

/** The all-day event body for a task (Microsoft Graph). The task id rides in a single-value extended property. */
export function toOutlookEvent(t: SyncTask): Record<string, unknown> {
  return {
    subject: summaryOf(t),
    body: { contentType: 'Text', content: descriptionOf(t) },
    start: { dateTime: `${t.planned_date}T00:00:00`, timeZone: 'UTC' },
    end: { dateTime: `${nextDay(t.planned_date as string)}T00:00:00`, timeZone: 'UTC' },
    isAllDay: true,
    singleValueExtendedProperties: [{ id: OUTLOOK_TASK_PROP, value: t.id }],
  };
}

export function fromOutlookEvent(ev: Record<string, unknown>): ExternalEvent | null {
  const id = ev.id;
  if (typeof id !== 'string' || id === '') return null;
  const props = ev.singleValueExtendedProperties as { id?: unknown; value?: unknown }[] | undefined;
  const taskId = props?.find((p) => p.id === OUTLOOK_TASK_PROP)?.value;
  if (typeof taskId !== 'string' || taskId === '') return null;
  const deleted = ev['@removed'] !== undefined;
  const start = ev.start as { dateTime?: unknown } | undefined;
  const raw = typeof start?.dateTime === 'string' ? start.dateTime : '';
  const date = !deleted && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
  return { external_id: id, task_id: taskId, date, updated_at: typeof ev.lastModifiedDateTime === 'string' ? ev.lastModifiedDateTime : null, deleted };
}

/** One of the person's own events, shown read only in My Work (never written, never stored). */
export interface UpcomingEvent {
  id: string;
  title: string;
  starts_on: string; // YYYY-MM-DD
  ends_on: string; // YYYY-MM-DD, inclusive
}

export interface ProviderClient {
  listUpcoming(accessToken: string, days: number): Promise<UpcomingEvent[]>;
  exchangeCode(code: string): Promise<Tokens>;
  refreshTokens(refreshToken: string): Promise<Tokens>;
  listEvents(accessToken: string, syncToken: string | null): Promise<{ events: ExternalEvent[]; nextSyncToken: string | null }>;
  createEvent(accessToken: string, task: SyncTask): Promise<{ id: string; updatedAt: string }>;
  updateEvent(accessToken: string, eventId: string, task: SyncTask): Promise<{ updatedAt: string }>;
  deleteEvent(accessToken: string, eventId: string): Promise<void>;
}

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_API = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/calendar.events';

async function googleTokens(f: FetchImpl, cfg: CalendarOAuthClient, body: Record<string, string>): Promise<Tokens> {
  const r = await callJson(f, GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  }, 'Google token exchange');
  if (typeof r.access_token !== 'string' || typeof r.expires_in !== 'number') throw new ProviderError('Google token exchange: unexpected answer', null, false);
  return { accessToken: r.access_token, refreshToken: typeof r.refresh_token === 'string' ? r.refresh_token : '', expiresIn: r.expires_in };
}

export class GoogleCalendarClient implements ProviderClient {
  constructor(
    private readonly cfg: CalendarOAuthClient,
    private readonly calendarId: string,
    private readonly fetchImpl: FetchImpl = fetch,
  ) {}

  authUrl(state: string): string {
    const q = new URLSearchParams({ client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, response_type: 'code', scope: GOOGLE_SCOPES, access_type: 'offline', prompt: 'consent', state });
    return `${GOOGLE_AUTH_URL}?${q.toString()}`;
  }

  exchangeCode(code: string): Promise<Tokens> {
    return googleTokens(this.fetchImpl, this.cfg, { code, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, redirect_uri: this.cfg.redirectUri, grant_type: 'authorization_code' });
  }

  refreshTokens(refreshToken: string): Promise<Tokens> {
    return googleTokens(this.fetchImpl, this.cfg, { refresh_token: refreshToken, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, grant_type: 'refresh_token' });
  }

  private headers(accessToken: string): Record<string, string> {
    return { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' };
  }

  private url(path: string): string {
    return `${GOOGLE_API}/calendars/${encodeURIComponent(this.calendarId)}${path}`;
  }

  async listEvents(accessToken: string, syncToken: string | null): Promise<{ events: ExternalEvent[]; nextSyncToken: string | null }> {
    const q = syncToken
      ? new URLSearchParams({ syncToken, singleEvents: 'true' })
      : new URLSearchParams({ timeMin: new Date(Date.now() - 30 * 86_400_000).toISOString(), timeMax: new Date(Date.now() + 365 * 86_400_000).toISOString(), singleEvents: 'true', showDeleted: 'true' });
    const out: ExternalEvent[] = [];
    let page: string | null = null;
    let next: string | null = null;
    do {
      const qs = new URLSearchParams(q);
      if (page) qs.set('pageToken', page);
      const r = await callJson(this.fetchImpl, `${this.url('/events')}?${qs.toString()}`, { headers: this.headers(accessToken) }, 'Google events list');
      for (const item of (r.items as Record<string, unknown>[] | undefined) ?? []) {
        const ev = fromGoogleEvent(item);
        if (ev) out.push(ev);
      }
      page = typeof r.nextPageToken === 'string' ? r.nextPageToken : null;
      next = typeof r.nextSyncToken === 'string' ? r.nextSyncToken : next;
    } while (page);
    return { events: out, nextSyncToken: next };
  }

  async listUpcoming(accessToken: string, days: number): Promise<UpcomingEvent[]> {
    const q = new URLSearchParams({ timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + days * 86_400_000).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    const r = await callJson(this.fetchImpl, `${this.url('/events')}?${q.toString()}`, { headers: this.headers(accessToken) }, 'Google upcoming events');
    const out: UpcomingEvent[] = [];
    for (const item of (r.items as Record<string, unknown>[] | undefined) ?? []) {
      const ev = upcomingFromGoogle(item);
      if (ev) out.push(ev);
    }
    return out;
  }

  async createEvent(accessToken: string, task: SyncTask): Promise<{ id: string; updatedAt: string }> {
    const r = await callJson(this.fetchImpl, this.url('/events'), { method: 'POST', headers: this.headers(accessToken), body: JSON.stringify(toGoogleEvent(task)) }, 'Google event create');
    if (typeof r.id !== 'string') throw new ProviderError('Google event create: unexpected answer', null, false);
    return { id: r.id, updatedAt: typeof r.updated === 'string' ? r.updated : new Date().toISOString() };
  }

  async updateEvent(accessToken: string, eventId: string, task: SyncTask): Promise<{ updatedAt: string }> {
    const r = await callJson(this.fetchImpl, this.url(`/events/${encodeURIComponent(eventId)}`), { method: 'PUT', headers: this.headers(accessToken), body: JSON.stringify(toGoogleEvent(task)) }, 'Google event update');
    return { updatedAt: typeof r.updated === 'string' ? r.updated : new Date().toISOString() };
  }

  async deleteEvent(accessToken: string, eventId: string): Promise<void> {
    await callJson(this.fetchImpl, this.url(`/events/${encodeURIComponent(eventId)}`), { method: 'DELETE', headers: this.headers(accessToken) }, 'Google event delete');
  }
}

const MS_LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const MS_AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize';
const GRAPH = 'https://graph.microsoft.com/v1.0';
export const OUTLOOK_SCOPES = 'Calendars.ReadWrite offline_access';

async function outlookTokens(f: FetchImpl, cfg: CalendarOAuthClient, body: Record<string, string>): Promise<Tokens> {
  const r = await callJson(f, MS_LOGIN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  }, 'Outlook token exchange');
  if (typeof r.access_token !== 'string' || typeof r.expires_in !== 'number') throw new ProviderError('Outlook token exchange: unexpected answer', null, false);
  return { accessToken: r.access_token, refreshToken: typeof r.refresh_token === 'string' ? r.refresh_token : '', expiresIn: r.expires_in };
}

export class OutlookCalendarClient implements ProviderClient {
  constructor(
    private readonly cfg: CalendarOAuthClient,
    private readonly calendarId: string,
    private readonly fetchImpl: FetchImpl = fetch,
  ) {}

  authUrl(state: string): string {
    const q = new URLSearchParams({ client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, response_type: 'code', scope: OUTLOOK_SCOPES, state });
    return `${MS_AUTH}?${q.toString()}`;
  }

  exchangeCode(code: string): Promise<Tokens> {
    return outlookTokens(this.fetchImpl, this.cfg, { code, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, redirect_uri: this.cfg.redirectUri, grant_type: 'authorization_code' });
  }

  refreshTokens(refreshToken: string): Promise<Tokens> {
    return outlookTokens(this.fetchImpl, this.cfg, { refresh_token: refreshToken, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, grant_type: 'refresh_token', scope: OUTLOOK_SCOPES });
  }

  private headers(accessToken: string): Record<string, string> {
    return { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json' };
  }

  /** The default calendar is addressed as /me/calendar; a named calendar as /me/calendars/{id}. */
  private base(): string {
    return this.calendarId === 'default' ? `${GRAPH}/me/calendar` : `${GRAPH}/me/calendars/${encodeURIComponent(this.calendarId)}`;
  }

  async listEvents(accessToken: string, syncToken: string | null): Promise<{ events: ExternalEvent[]; nextSyncToken: string | null }> {
    const out: ExternalEvent[] = [];
    // the stored delta link is a URL: it is used with the Bearer token only when it points to Graph; anything else starts a full read again
    const first = `${this.base()}/events/delta?$select=id,subject,start,end,isAllDay,lastModifiedDateTime,singleValueExtendedProperties`;
    let url = syncToken && isProviderUrl(syncToken, GRAPH_HOSTS) ? syncToken : first;
    let next: string | null = null;
    for (let pages = 0; pages < 20; pages++) {
      const r = await callJson(this.fetchImpl, url, { headers: this.headers(accessToken) }, 'Outlook events delta');
      for (const item of (r.value as Record<string, unknown>[] | undefined) ?? []) {
        const ev = fromOutlookEvent(item);
        if (ev) out.push(ev);
      }
      if (typeof r['@odata.deltaLink'] === 'string') { next = assertProviderUrl(r['@odata.deltaLink'] as string, GRAPH_HOSTS, 'Outlook events delta'); break; }
      if (typeof r['@odata.nextLink'] === 'string') { url = assertProviderUrl(r['@odata.nextLink'] as string, GRAPH_HOSTS, 'Outlook events delta'); continue; }
      break;
    }
    return { events: out, nextSyncToken: next };
  }

  async listUpcoming(accessToken: string, days: number): Promise<UpcomingEvent[]> {
    const q = new URLSearchParams({ startDateTime: new Date().toISOString(), endDateTime: new Date(Date.now() + days * 86_400_000).toISOString(), $top: '250', $select: 'id,subject,start,end,isAllDay,isCancelled' });
    q.set('$expand', `singleValueExtendedProperties($filter=id eq '${OUTLOOK_TASK_PROP}')`);
    const r = await callJson(this.fetchImpl, `${this.base()}/calendarView?${q.toString()}`, { headers: { ...this.headers(accessToken), prefer: 'outlook.timezone="UTC"' } }, 'Outlook upcoming events');
    const out: UpcomingEvent[] = [];
    for (const item of (r.value as Record<string, unknown>[] | undefined) ?? []) {
      const ev = upcomingFromOutlook(item);
      if (ev) out.push(ev);
    }
    return out;
  }

  async createEvent(accessToken: string, task: SyncTask): Promise<{ id: string; updatedAt: string }> {
    const r = await callJson(this.fetchImpl, `${this.base()}/events`, { method: 'POST', headers: this.headers(accessToken), body: JSON.stringify(toOutlookEvent(task)) }, 'Outlook event create');
    if (typeof r.id !== 'string') throw new ProviderError('Outlook event create: unexpected answer', null, false);
    return { id: r.id, updatedAt: typeof r.lastModifiedDateTime === 'string' ? r.lastModifiedDateTime : new Date().toISOString() };
  }

  async updateEvent(accessToken: string, eventId: string, task: SyncTask): Promise<{ updatedAt: string }> {
    const r = await callJson(this.fetchImpl, `${this.base()}/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', headers: this.headers(accessToken), body: JSON.stringify(toOutlookEvent(task)) }, 'Outlook event update');
    return { updatedAt: typeof r.lastModifiedDateTime === 'string' ? r.lastModifiedDateTime : new Date().toISOString() };
  }

  async deleteEvent(accessToken: string, eventId: string): Promise<void> {
    await callJson(this.fetchImpl, `${this.base()}/events/${encodeURIComponent(eventId)}`, { method: 'DELETE', headers: this.headers(accessToken) }, 'Outlook event delete');
  }
}

// ------------------------------------------------------------------ pure planning

export interface PushPlan {
  create: SyncTask[];
  update: { task: SyncTask; link: SyncLink }[];
  delete: SyncLink[];
}

/** Same instant, whatever the spelling: provider stamps (RFC 3339) and database stamps (timestamptz) never spell alike. */
function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) ? a === b : x === y;
}

/** What the local side must push: new dated tasks, locally changed dates, and links whose task left My Work or lost its date. */
export function planPush(tasks: SyncTask[], links: SyncLink[]): PushPlan {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const plan: PushPlan = { create: [], update: [], delete: [] };
  for (const t of tasks) {
    if (!t.planned_date) continue;
    const link = links.find((l) => l.task_id === t.id);
    if (!link) plan.create.push(t);
    else if (!sameInstant(t.updated_at, link.local_updated_at)) plan.update.push({ task: t, link });
  }
  for (const l of links) {
    const t = byId.get(l.task_id);
    if (!t || !t.planned_date) plan.delete.push(l);
  }
  return plan;
}

export interface PullPlan {
  /** External changes to apply: the task id and the new planned date (null clears it when the event was deleted). */
  apply: { task_id: string; date: string | null }[];
  /** Both sides changed since the last sync: the local value wins; the conflict is recorded, not applied. */
  conflicts: { task_id: string; external_date: string | null }[];
}

/** What the external side must pull in: an external change applies only when the task is untouched since the last sync. */
export function planPull(external: ExternalEvent[], links: SyncLink[], tasks: SyncTask[]): PullPlan {
  const plan: PullPlan = { apply: [], conflicts: [] };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const linkByTask = new Map(links.map((l) => [l.task_id, l]));
  for (const ev of external) {
    if (!ev.task_id) continue;
    const link = linkByTask.get(ev.task_id);
    const task = byId.get(ev.task_id);
    if (!link || !task) continue; // an event with no link is not ours to adopt
    if (ev.updated_at !== null && sameInstant(ev.updated_at, link.external_updated_at)) continue; // unchanged outside
    if (ev.date === task.planned_date && !ev.deleted) continue; // already in step
    if (!sameInstant(task.updated_at, link.local_updated_at)) {
      plan.conflicts.push({ task_id: ev.task_id, external_date: ev.deleted ? null : ev.date });
      continue;
    }
    plan.apply.push({ task_id: ev.task_id, date: ev.deleted ? null : ev.date });
  }
  return plan;
}

// ------------------------------------------------------------------ OAuth state

/** How long a started connect flow stays good (migration 9162 enforces it in the database, this is the same number for the docs and the cookie). */
export const OAUTH_STATE_MINUTES = 10;
/** The shape of the state and of the binding cookie: 32 random bytes in base64url. */
export const OAUTH_SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

export const sha256Hex = (v: string): string => createHash('sha256').update(v, 'utf8').digest('hex');

/**
 * The secrets of one connect flow. `state` goes to the provider and back in the callback URL; `binding` stays in an HttpOnly cookie of the
 * browser that started the flow. Only the two hashes are stored (calendar_oauth_states), so a copy of the table opens nothing.
 */
export function newOAuthSecrets(): { state: string; binding: string; stateHash: string; bindingHash: string } {
  const state = randomBytes(32).toString('base64url');
  const binding = randomBytes(32).toString('base64url');
  return { state, binding, stateHash: sha256Hex(state), bindingHash: sha256Hex(binding) };
}

// ------------------------------------------------------------------ links the provider hands back

/** The only host Microsoft Graph pagination and delta links may point to; the Bearer token is never sent anywhere else. */
export const GRAPH_HOSTS: ReadonlySet<string> = new Set(['graph.microsoft.com']);

/** A link taken from a provider answer (or from the stored delta link) is followed with the Bearer token only if it is https on the provider's own host. */
export function assertProviderUrl(raw: string, hosts: ReadonlySet<string>, what: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ProviderError(`${what}: the provider sent a link that is not a URL`, null, false);
  }
  if (u.protocol !== 'https:' || !hosts.has(u.hostname.toLowerCase()) || u.username !== '' || u.password !== '' || (u.port !== '' && u.port !== '443')) {
    throw new ProviderError(`${what}: the provider sent a link to another host`, null, false);
  }
  return u.toString();
}

export function isProviderUrl(raw: string, hosts: ReadonlySet<string>): boolean {
  try {
    assertProviderUrl(raw, hosts, 'check');
    return true;
  } catch {
    return false;
  }
}
