import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { gated } from '../jobs/job-gate';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';
import {
  CALENDAR_KINDS, CalendarKind, CalendarSyncConfig, CanonicalEvent, buildTokenRefreshRequest,
  calendarAuthorizeUrl, calendarCodeExchangeRequest, calendarEventUrl, calendarListCalendarsUrl,
  calendarMissingConfig, calendarProviderOf, calendarSyncConfig, calendarWindowListUrl,
  effectiveInternalStamp, fromGoogleEvent, fromOutlookEvent, mapProviderCalendar,
  parseCalendarSecret, planCalendarSync, toGoogleEvent, toOutlookEvent,
} from './calendar-sync';
import { allowlistPinnedFetch, CALENDAR_TRANSPORT_ALLOWLIST } from '../integrations/allowlist-pinned';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const reasonBody = z.object({ reason }).strict();
const syncBody = z.object({ dry_run: z.boolean().default(false), reason }).strict();
const oauthCallbackBody = z.object({
  code: z.string().trim().min(1).max(4000),
  state: z.string().trim().min(16).max(200),
  reason,
}).strict();

const PROVIDER_TIMEOUT_MS = 30_000;

interface TokenCache { token: string; expiresAt: number; fingerprint: string }
interface LinkRow {
  id: string; calendar_id: string; meeting_id: string; external_id: string;
  etag: string | null; internal_updated_at: string | null;
  external_updated_at: string | null; last_synced_at: string | null;
}

/**
 * Google Calendar / Outlook two-way sync (migration 99990, point 25) on the
 * external-integrations framework: off by default, a System Admin links the
 * account from Settings (OAuth authorization-code flow, refresh token sealed
 * in the secret envelope and renewed automatically), picks calendars from the
 * provider list, sets direction/interval/window and flips the toggle. The
 * scheduled calendar_sync job and the manual button run the same pass between
 * Connect meetings and every selected calendar; links and runs are recorded
 * through the audited database doors (RLS-closed tables).
 */
@Injectable()
export class CalendarSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('calendar-sync');
  private readonly tokens = new Map<CalendarKind, TokenCache>();
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private readonly lastSyncAt = new Map<CalendarKind, number>();

  constructor(
    private readonly ext: ExternalIntegrationsService,
    private readonly doorSvc: DbDoorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(
      () => void gated(this.doorSvc.database(), 'calendar_sync', () => this.scheduledPass()),
      60_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Scheduled pass on each kind's admin interval; off/incomplete kinds stay silent here. */
  async scheduledPass(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const kind of CALENDAR_KINDS) {
        try {
          const ctx = await this.context(kind, true);
          if (!ctx.cfg.sync_enabled) continue;
          const intervalMs = (ctx.cfg.sync_interval_minutes ?? 60) * 60_000;
          if (Date.now() - (this.lastSyncAt.get(kind) ?? 0) < intervalMs) continue;
          this.lastSyncAt.set(kind, Date.now());
          await this.synchronizeInternal(kind, false, 'Scheduled calendar synchronization.', true);
        } catch (e) {
          this.log.warn(`calendar sync ${kind} skipped: ${e instanceof Error ? e.message : 'failed'}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private kind(raw: string): CalendarKind {
    if (!(CALENDAR_KINDS as readonly string[]).includes(raw)) throw problems.notFound();
    return raw as CalendarKind;
  }

  private async context(rawKind: string, viaJob = false): Promise<{
    kind: CalendarKind; cfg: CalendarSyncConfig; secret: ReturnType<typeof parseCalendarSecret>;
  }> {
    const kind = this.kind(rawKind);
    const s = viaJob
      ? await this.ext.integrationSettingForJob(kind, 'calendar_sync')
      : await this.ext.integrationSetting(kind);
    if (!s.enabled) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: `${kind === 'google_calendar' ? 'Google Calendar' : 'Outlook calendar'} sync is off. A System Admin enables it in Settings first.`,
      });
    }
    const cfg = calendarSyncConfig(s.config);
    const secret = parseCalendarSecret(s.secret);
    const missing = calendarMissingConfig(kind, cfg, secret);
    if (missing.length > 0) {
      throw problems.validation(missing.map((m) => ({
        path: m.startsWith('secret.') ? `/secret/${m.slice('secret.'.length)}` : `/config/${m}`,
        code: 'invalid',
        message: `Enter ${m} in Settings before using calendar sync.`,
      })));
    }
    return { kind, cfg, secret };
  }

  /** Allowlist + DNS-pinned provider transport (package 7 repair): fixed
   * Google/Microsoft hosts only, redirects never followed, sealed tokens
   * cannot be steered to another host. */
  /** Replaced in tests with a mock provider; production is allowlist+pinned. */
  transport: typeof allowlistPinnedFetch = allowlistPinnedFetch;
  private async pinnedJson(url: string, init: { method?: string; headers?: Record<string, string>; body?: string }):
    Promise<{ status: number; ok: boolean; data: Json }> {
    const r = await this.transport(url,
      { ...init, timeoutMs: PROVIDER_TIMEOUT_MS }, CALENDAR_TRANSPORT_ALLOWLIST);
    let data: Json = {};
    try { data = r.text ? (JSON.parse(r.text) as Json) : {}; } catch { data = {}; }
    return { status: r.status, ok: r.ok, data };
  }

  /** Access token from the sealed refresh token, renewed automatically and cached to expiry. */
  private async accessToken(ctx: {
    kind: CalendarKind; cfg: CalendarSyncConfig; secret: ReturnType<typeof parseCalendarSecret>;
  }): Promise<string> {
    const fingerprint = [ctx.cfg.client_id, ctx.cfg.tenant_id ?? '',
      ctx.secret.client_secret ? 's' : '', ctx.secret.refresh_token ? 'r' : ''].join('|');
    const cached = this.tokens.get(ctx.kind);
    if (cached && cached.fingerprint === fingerprint && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }
    const req = buildTokenRefreshRequest(calendarProviderOf(ctx.kind), {
      clientId: ctx.cfg.client_id ?? '',
      clientSecret: ctx.secret.client_secret ?? '',
      refreshToken: ctx.secret.refresh_token ?? '',
      tenant: ctx.cfg.tenant_id,
    });
    let res: { status: number; ok: boolean; data: Json };
    try {
      res = await this.pinnedJson(req.url, { method: 'POST', headers: req.headers, body: req.body });
    } catch {
      throw new ProblemException(502, 'service_unavailable',
        { detail: 'The calendar provider sign-in could not be reached.' });
    }
    const data = res.data;
    if (!res.ok || typeof data.access_token !== 'string') {
      const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
      throw new ProblemException(502, 'service_unavailable', {
        detail: `The calendar provider refused the linked account (${code}). Link the account again in Settings.`,
      });
    }
    const ttl = typeof data.expires_in === 'number' ? data.expires_in : 3600;
    this.tokens.set(ctx.kind, {
      token: data.access_token, expiresAt: Date.now() + ttl * 1000, fingerprint,
    });
    return data.access_token;
  }

  private async provider(
    ctx: { kind: CalendarKind; cfg: CalendarSyncConfig; secret: ReturnType<typeof parseCalendarSecret> },
    method: string,
    url: string,
    json?: unknown,
  ): Promise<{ status: number; data: Json }> {
    const token = await this.accessToken(ctx);
    let res: { status: number; ok: boolean; data: Json };
    try {
      res = await this.pinnedJson(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: json !== undefined ? JSON.stringify(json) : undefined,
      });
    } catch {
      throw new ProblemException(502, 'service_unavailable',
        { detail: 'The calendar provider could not be reached.' });
    }
    const data = res.data;
    if (!res.ok) {
      const err = (data.error as Json | undefined) ?? {};
      const code = typeof err.code === 'string' ? err.code
        : typeof err.status === 'string' ? err.status : `http_${res.status}`;
      throw new ProblemException(502, 'service_unavailable', {
        detail: `The calendar provider refused the request (${code}).`,
      });
    }
    return { status: res.status, data };
  }

  private door(viaJob: boolean, sql: Prisma.Sql): Promise<Json> {
    return viaJob ? this.ext.integrationDoorJob(sql, 'calendar_sync') : this.ext.integrationDoor(sql);
  }

  async status(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_status_json(${kind}::text) AS r`);
  }

  async runs(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_runs_json(${kind}::text) AS r`);
  }

  async links(rawKind: string): Promise<Json> {
    const kind = this.kind(rawKind);
    return this.ext.integrationDoor(
      Prisma.sql`SELECT cal_sync_links_json(${kind}::text, ${null}::text) AS r`);
  }

  /** Calendars of the linked account, for the admin to pick from the settings screen. */
  async listCalendars(rawKind: string): Promise<Json> {
    const ctx = await this.context(rawKind);
    const provider = calendarProviderOf(ctx.kind);
    const { data } = await this.provider(ctx, 'GET', calendarListCalendarsUrl(provider));
    const items = (Array.isArray(data.items) ? (data.items as Json[])
      : Array.isArray(data.value) ? (data.value as Json[]) : [])
      .map((raw) => mapProviderCalendar(provider, raw, ctx.cfg.calendar_ids));
    return { kind: ctx.kind, selected: ctx.cfg.calendar_ids ?? [], items };
  }

  /** Real connection test in the provider protocol: token renewal plus the calendar list. */
  async testConnection(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const kind = this.kind(rawKind);
    try {
      const listed = await this.listCalendars(kind);
      const detail = {
        calendars: (listed.items as unknown[]).length,
        selected: (listed.selected as string[]).length,
      };
      await this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_run_record(${JSON.stringify({
        kind, status: 'ok', detail: { test: true, ...detail },
      })}::jsonb, ${b.reason}::text) AS r`);
      return { kind, ok: true, ...detail };
    } catch (e) {
      const detail = e instanceof ProblemException ? e.opts.detail ?? e.message : 'connection test failed';
      await this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_run_record(${JSON.stringify({
        kind, status: 'failed', detail: { test: true }, error: detail,
      })}::jsonb, ${b.reason}::text) AS r`).catch((err: unknown) => { console.warn('[p1] calendar-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw e;
    }
  }

  // ---- Interactive OAuth: admin links the account once, refresh token sealed ----
  async oauthStart(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const kind = this.kind(rawKind);
    const s = await this.ext.integrationSetting(kind);
    const cfg = calendarSyncConfig(s.config);
    const missing = [
      ...(!cfg.client_id ? ['client_id'] : []),
      ...(!cfg.oauth_redirect_uri ? ['oauth_redirect_uri'] : []),
      ...(kind === 'outlook_calendar' && !cfg.tenant_id ? ['tenant_id'] : []),
    ];
    if (missing.length > 0) {
      throw problems.validation(missing.map((m) => ({
        path: `/config/${m}`, code: 'invalid', message: `Enter ${m} in Settings before linking the account.`,
      })));
    }
    const state = randomBytes(32).toString('base64url');
    const stateHash = createHash('sha256').update(state).digest('hex');
    await this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_oauth_state_create(
      ${kind}::text, ${stateHash}::text, ${b.reason}::text) AS r`);
    return { kind, authorize_url: calendarAuthorizeUrl(calendarProviderOf(kind), cfg, state) };
  }

  async oauthCallback(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(oauthCallbackBody, raw);
    const kind = this.kind(rawKind);
    const stateHash = createHash('sha256').update(b.state).digest('hex');
    await this.ext.integrationDoor(Prisma.sql`SELECT cal_sync_oauth_state_consume(
      ${kind}::text, ${stateHash}::text) AS r`);
    const s = await this.ext.integrationSetting(kind);
    const cfg = calendarSyncConfig(s.config);
    const secret = parseCalendarSecret(s.secret);
    const req = calendarCodeExchangeRequest(calendarProviderOf(kind), cfg, secret, b.code);
    let res: { status: number; ok: boolean; data: Json };
    try {
      res = await this.pinnedJson(req.url, { method: 'POST', headers: req.headers, body: req.body });
    } catch {
      throw new ProblemException(502, 'service_unavailable',
        { detail: 'The calendar provider sign-in could not be reached.' });
    }
    const data = res.data;
    if (!res.ok || typeof data.refresh_token !== 'string') {
      const code = typeof data.error === 'string' ? data.error : `http_${res.status}`;
      throw new ProblemException(502, 'service_unavailable', {
        detail: `The calendar provider refused the authorization code (${code}). Link the account again.`,
      });
    }
    const envelope = JSON.stringify({
      ...(secret.client_secret ? { client_secret: secret.client_secret } : {}),
      refresh_token: data.refresh_token,
    });
    await this.ext.saveSetting(kind, {
      enabled: s.enabled, config: s.config, secret: envelope,
      clear_secret: false, reason: b.reason,
    });
    this.tokens.delete(kind);
    return { kind, connected: true };
  }

  async synchronize(rawKind: string, raw: unknown): Promise<Json> {
    const b = parse(syncBody, raw);
    return this.synchronizeInternal(this.kind(rawKind), b.dry_run, b.reason, false);
  }

  private async externalEvents(
    ctx: { kind: CalendarKind; cfg: CalendarSyncConfig; secret: ReturnType<typeof parseCalendarSecret> },
    calendarId: string, fromIso: string, toIso: string,
  ): Promise<CanonicalEvent[]> {
    const provider = calendarProviderOf(ctx.kind);
    const max = ctx.cfg.sync_max_events ?? 500;
    const events: CanonicalEvent[] = [];
    let page: string | undefined;
    do {
      const { data } = await this.provider(ctx, 'GET',
        calendarWindowListUrl(provider, calendarId, fromIso, toIso, page));
      const items = (Array.isArray(data.items) ? (data.items as Json[])
        : Array.isArray(data.value) ? (data.value as Json[]) : []);
      for (const raw of items) {
        events.push(provider === 'google' ? fromGoogleEvent(raw) : fromOutlookEvent(raw));
        if (events.length >= max) break;
      }
      page = typeof data.nextPageToken === 'string' ? data.nextPageToken
        : typeof data['@odata.nextLink'] === 'string' ? (data['@odata.nextLink'] as string)
          : undefined;
    } while (page && events.length < max);
    return events;
  }

  /**
   * One two-way pass for every selected calendar. Internal Connect meetings in
   * the window are matched to external events by link, then by the internal id
   * carried in the external event; the pure plan decides create/update/delete
   * per direction and conflict stamp, and every applied action refreshes the
   * link stamps so the next pass is a noop, never a flap.
   */
  private async synchronizeInternal(
    kind: CalendarKind, dryRun: boolean, reasonText: string, viaJob: boolean,
  ): Promise<Json> {
    const ctx = await this.context(kind, viaJob);
    const now = Date.now();
    const from = new Date(now - (ctx.cfg.sync_window_past_days ?? 30) * 86_400_000);
    const to = new Date(now + (ctx.cfg.sync_window_future_days ?? 180) * 86_400_000);
    const meetingsJson = await this.door(viaJob, Prisma.sql`SELECT cal_sync_meetings_json(
      ${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz,
      ${ctx.cfg.sync_max_events ?? 500}::int) AS r`);
    const meetings = (Array.isArray(meetingsJson.items) ? meetingsJson.items : []) as Json[];
    const totals: Record<string, number> = {};
    let applied = 0;
    let failed = 0;
    const perCalendar: Json[] = [];
    for (const calendarId of ctx.cfg.calendar_ids ?? []) {
      const linksJson = await this.door(viaJob, Prisma.sql`SELECT cal_sync_links_json(
        ${kind}::text, ${calendarId}::text) AS r`);
      const links = (Array.isArray(linksJson.items) ? linksJson.items : []) as unknown as LinkRow[];
      const linkByMeeting = new Map(links.map((l) => [l.meeting_id, l]));
      const linkByExternal = new Map(links.map((l) => [l.external_id, l]));
      const external = await this.externalEvents(ctx, calendarId, from.toISOString(), to.toISOString());
      const externalById = new Map(external.map((e) => [e.externalId ?? e.id, e]));
      const internal: CanonicalEvent[] = meetings.map((m) => {
        const link = linkByMeeting.get(String(m.id));
        const ext = link ? externalById.get(link.external_id) : undefined;
        return {
          id: String(m.id),
          externalId: link?.external_id ?? null,
          title: String(m.title ?? ''),
          description: typeof m.body === 'string' && m.body ? m.body : null,
          location: typeof m.location === 'string' ? m.location : null,
          startsAt: String(m.starts_at ?? ''),
          endsAt: String(m.ends_at ?? ''),
          allDay: false,
          attendees: Array.isArray(m.attendees) ? (m.attendees as string[]) : [],
          updatedAt: ext
            ? effectiveInternalStamp({
              meeting_updated_at: String(m.updated_at ?? ''),
              link_synced_at: link?.last_synced_at ?? null,
              link_external_updated_at: link?.external_updated_at ?? null,
              external_updated_at: ext.updatedAt,
            })
            : String(m.updated_at ?? ''),
          deleted: m.status === 'cancelled',
          etag: link?.etag ?? null,
        };
      });
      const internalById = new Map(internal.map((e) => [e.id, e]));
      // External events already linked to a meeting outside the window keep
      // their meeting id, so they are matched, never duplicated inbound.
      const externalMapped = external.map((e) => {
        const link = e.externalId ? linkByExternal.get(e.externalId) : undefined;
        return link && !internalById.has(link.meeting_id)
          ? { ...e, id: link.meeting_id }
          : e;
      });
      const plan = planCalendarSync(internal, externalMapped, ctx.cfg.direction ?? 'two_way');
      const counts: Record<string, number> = {};
      for (const action of plan) {
        counts[action.kind] = (counts[action.kind] ?? 0) + 1;
        totals[action.kind] = (totals[action.kind] ?? 0) + 1;
        if (dryRun || action.kind === 'noop') continue;
        try {
          await this.applyAction(ctx, calendarId, action.kind, action.id,
            internalById, externalMapped, linkByMeeting, linkByExternal, reasonText, viaJob);
          applied += 1;
        } catch (e) {
          failed += 1;
          this.log.warn(`calendar sync ${kind} ${action.kind} ${action.id} failed: ${e instanceof Error ? e.message : 'failed'}`);
        }
      }
      perCalendar.push({
        calendar_id: calendarId, internal: internal.length,
        external: external.length, counts,
      });
    }
    const result: Json = {
      kind, dry_run: dryRun, direction: ctx.cfg.direction ?? 'two_way',
      window: { from: from.toISOString(), to: to.toISOString() },
      calendars: perCalendar, counts: totals, applied, failed,
    };
    await this.door(viaJob, Prisma.sql`SELECT cal_sync_run_record(${JSON.stringify({
      kind, status: dryRun ? 'dry_run' : failed > 0 ? 'failed' : 'ok',
      detail: { counts: totals, applied, failed, calendars: perCalendar.length },
      error: failed > 0 ? `${failed} calendar sync action(s) failed` : null,
    })}::jsonb, ${reasonText}::text) AS r`).catch((err: unknown) => { console.warn('[p1] calendar-sync.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    return result;
  }

  private async saveLink(
    kind: CalendarKind, calendarId: string, meetingId: string,
    external: CanonicalEvent, internalUpdatedAt: string, viaJob: boolean, reasonText: string,
  ): Promise<void> {
    await this.door(viaJob, Prisma.sql`SELECT cal_sync_link_save(${JSON.stringify({
      kind, calendar_id: calendarId, meeting_id: meetingId,
      external_id: external.externalId ?? external.id, etag: external.etag,
      internal_updated_at: internalUpdatedAt || null,
      external_updated_at: external.updatedAt || null,
      status: external.deleted ? 'deleted' : 'active',
    })}::jsonb, ${reasonText}::text) AS r`);
  }

  private async applyAction(
    ctx: { kind: CalendarKind; cfg: CalendarSyncConfig; secret: ReturnType<typeof parseCalendarSecret> },
    calendarId: string,
    actionKind: string,
    actionId: string,
    internalById: Map<string, CanonicalEvent>,
    external: CanonicalEvent[],
    linkByMeeting: Map<string, LinkRow>,
    linkByExternal: Map<string, LinkRow>,
    reasonText: string,
    viaJob: boolean,
  ): Promise<void> {
    const provider = calendarProviderOf(ctx.kind);
    const internal = internalById.get(actionId);
    const externalEvent = external.find((e) => e.id === actionId)
      ?? (internal?.externalId
        ? external.find((e) => e.externalId === internal.externalId)
        : undefined);
    if ((actionKind === 'create_external' || actionKind === 'update_external') && internal) {
      const body = provider === 'google' ? toGoogleEvent(internal) : toOutlookEvent(internal);
      const url = calendarEventUrl(provider, calendarId,
        actionKind === 'update_external' ? (internal.externalId ?? undefined) : undefined,
        ctx.cfg.send_updates);
      const { data } = await this.provider(ctx,
        actionKind === 'create_external' ? 'POST' : 'PATCH', url, body);
      const saved = provider === 'google' ? fromGoogleEvent(data) : fromOutlookEvent(data);
      await this.saveLink(ctx.kind, calendarId, internal.id,
        { ...saved, externalId: saved.externalId ?? internal.externalId },
        internal.updatedAt, viaJob, reasonText);
      return;
    }
    if (actionKind === 'delete_external') {
      const externalId = internal?.externalId ?? externalEvent?.externalId;
      if (!externalId) return;
      try {
        await this.provider(ctx, 'DELETE',
          calendarEventUrl(provider, calendarId, externalId, ctx.cfg.send_updates));
      } catch (e) {
        // Already gone on the provider is the desired end state.
        if (!(e instanceof ProblemException) || !(e.opts.detail ?? '').includes('http_404')) throw e;
      }
      const link = (internal ? linkByMeeting.get(internal.id) : undefined)
        ?? linkByExternal.get(externalId);
      if (link) {
        await this.door(viaJob, Prisma.sql`SELECT cal_sync_link_delete(
          ${ctx.kind}::text, ${link.id}::uuid, ${reasonText}::text) AS r`);
      }
      return;
    }
    if (actionKind === 'delete_internal' && !externalEvent && internal) {
      // The linked external copy was deleted on the provider and is absent
      // from the list: cancel the internal meeting and drop the link.
      await this.door(viaJob, Prisma.sql`SELECT cal_sync_meeting_apply(
        ${JSON.stringify({
          meeting_id: internal.id,
          title: internal.title,
          description: internal.description,
          location: internal.location,
          starts_at: internal.startsAt,
          ends_at: internal.endsAt,
          deleted: true,
          attendees: internal.attendees,
          organizer_email: ctx.cfg.account_email ?? null,
        })}::jsonb, ${reasonText}::text) AS r`);
      const link = linkByMeeting.get(internal.id);
      if (link) {
        await this.door(viaJob, Prisma.sql`SELECT cal_sync_link_delete(
          ${ctx.kind}::text, ${link.id}::uuid, ${reasonText}::text) AS r`);
      }
      return;
    }
    if ((actionKind === 'create_internal' || actionKind === 'update_internal'
      || actionKind === 'delete_internal') && externalEvent) {
      const link = externalEvent.externalId
        ? linkByExternal.get(externalEvent.externalId)
        : undefined;
      const meetingId = actionKind === 'create_internal'
        ? (link?.meeting_id ?? null)
        : (internal?.id ?? link?.meeting_id ?? null);
      const appliedMeeting = await this.door(viaJob, Prisma.sql`SELECT cal_sync_meeting_apply(
        ${JSON.stringify({
          meeting_id: meetingId,
          title: externalEvent.title,
          description: externalEvent.description,
          location: externalEvent.location,
          starts_at: externalEvent.startsAt,
          ends_at: externalEvent.endsAt,
          deleted: actionKind === 'delete_internal' || externalEvent.deleted,
          attendees: externalEvent.attendees,
          organizer_email: ctx.cfg.account_email ?? null,
        })}::jsonb, ${reasonText}::text) AS r`);
      if (actionKind === 'delete_internal') {
        const deadLink = link ?? linkByMeeting.get(String(appliedMeeting.id));
        if (deadLink) {
          await this.door(viaJob, Prisma.sql`SELECT cal_sync_link_delete(
            ${ctx.kind}::text, ${deadLink.id}::uuid, ${reasonText}::text) AS r`);
        }
        return;
      }
      await this.saveLink(ctx.kind, calendarId, String(appliedMeeting.id),
        externalEvent, String(appliedMeeting.updated_at ?? ''), viaJob, reasonText);
    }
  }
}
