import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseCookie } from '../auth/session.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { APP_CONFIG, AppConfig, type CalendarOAuthClient } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { JobRunsService } from '../jobs/job-runs.service';
import { WorkflowService } from '../workflow/workflow.service';
import {
  GoogleCalendarClient, OAUTH_SECRET_RE, OAUTH_STATE_MINUTES, OutlookCalendarClient, newOAuthSecrets, planPull, planPush, sha256Hex,
  type ExternalEvent, type ProviderClient, type SyncLink, type SyncTask,
} from './calendar-providers';

const EVERY_MS = 5 * 60 * 1000; // the tick; each connection is synced when its last run is older than the poll interval of the setting
const CALLBACK_PATH = '/api/v1/me/calendar-sync/callback';
/** The binding cookie of a connect flow. Lax, not Strict: the provider sends the browser back to the callback from another site. */
export const CAL_STATE_COOKIE = 'sham_calstate';
const CAL_STATE_COOKIE_PATH = '/api/v1/me/calendar-sync';
const PROVIDERS = ['google', 'outlook'] as const;
type Provider = (typeof PROVIDERS)[number];

const providerSchema = z.enum(PROVIDERS);
const putSchema = z.object({
  enabled: z.boolean(),
  poll_minutes: z.number().int().min(5).max(1440),
  push: z.boolean(),
  pull: z.boolean(),
  pull_days: z.number().int().min(1).max(365),
  reason: z.string().trim().min(3).max(500),
}).strict();
const appSchema = z.object({
  client_id: z.string().trim().min(3).max(300),
  client_secret: z.string().min(3).max(500),
  reason: z.string().trim().min(3).max(500),
}).strict();

interface PublicState { enabled: boolean; push: boolean; pull: boolean; pull_days: number; google: boolean; outlook: boolean }
interface AdminState { version: number; [k: string]: unknown }

const saveSchema = z.object({
  provider: z.enum(PROVIDERS),
  calendar_id: z.string().trim().min(1).max(200),
  display_name: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional(),
}).strict();

interface ConnectionTokens {
  id: string; user_id: string; provider: Provider; calendar_id: string;
  access_token_enc: string; refresh_token_enc: string; token_expires_at: string | null;
  sync_token: string | null; enabled: boolean;
}

/**
 * Two-way Google/Outlook calendar sync (FT-17, contract 0.15.4252, migration 4252): the planned dates of the caller's open tasks
 * (ball in their court) sync both ways with one external calendar per provider. The SLA due date is never written.
 */
@Injectable()
export class CalendarSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('CalendarSync');
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  constructor(
    private readonly db: DbService,
    private readonly workflow: WorkflowService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.runAll(), EVERY_MS);
    this.timer.unref();
    void this.runAll();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest('The encryption key is not configured.');
    return k;
  }

  private redirectUri(): string | null {
    const env = this.config.calendar?.google?.redirectUri ?? this.config.calendar?.outlook?.redirectUri;
    if (env) return env;
    return this.config.appBaseUrl ? `${this.config.appBaseUrl}${CALLBACK_PATH}` : null;
  }

  private notConfigured(provider: Provider, why: string): ProblemException {
    return new ProblemException(409, 'calendar_not_configured', { detail: `Calendar sync for ${provider} is not available: ${why}.` });
  }

  /** Whether the sync is on (an administrator's switch, off by default and off under the export lock) and its push and pull switches. Needs a signed-in actor or a worker user context. */
  private async publicState(): Promise<PublicState> {
    const r = await this.db.tx.$queryRaw<{ j: PublicState }[]>(Prisma.sql`SELECT calendar_sync_public_state() AS j`);
    return r[0]!.j;
  }

  /**
   * The OAuth client of one provider: the one an administrator entered in Settings (secret decrypted here, authenticated data `app:<provider>`),
   * else the environment client of 4252. Nothing without the administrator's switch.
   */
  private async appCfg(provider: Provider): Promise<CalendarOAuthClient> {
    if (!(await this.publicState()).enabled) throw this.notConfigured(provider, 'it is turned off');
    // the encrypted secret is released to the internal (job) context only, never to a user session: read it in its own transaction without an actor
    const stored = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('calendar_sync'));
      const r = await tx.$queryRaw<{ j: { client_id: string; client_secret_enc: string } | null }[]>(Prisma.sql`SELECT calendar_sync_app_get(${provider}::text) AS j`);
      return r[0]?.j ?? null;
    }, { maxWait: 10_000, timeout: 30_000 });
    if (stored) {
      const redirectUri = this.redirectUri();
      if (!redirectUri) throw this.notConfigured(provider, 'the public address of the workspace is not set');
      return { clientId: stored.client_id, clientSecret: decryptSecret(this.key(), `app:${provider}`, stored.client_secret_enc).toString('utf8'), redirectUri };
    }
    const env = this.config.calendar?.[provider];
    if (!env) throw this.notConfigured(provider, 'no client is set up');
    return env;
  }

  private clientFrom(provider: Provider, calendarId: string, cfg: CalendarOAuthClient): ProviderClient {
    return provider === 'google' ? new GoogleCalendarClient(cfg, calendarId) : new OutlookCalendarClient(cfg, calendarId);
  }

  private async client(provider: Provider, calendarId: string): Promise<ProviderClient> {
    return this.clientFrom(provider, calendarId, await this.appCfg(provider));
  }

  // ------------------------------------------------------------------ admin (Settings, SLA and time, Calendar)
  private adminView(j: AdminState) {
    return { ...j, redirect_uri: this.redirectUri() };
  }

  /** GET /settings/calendar-sync (the database door checks admin.settings). */
  async adminState() {
    const r = await this.db.tx.$queryRaw<{ j: AdminState }[]>(Prisma.sql`SELECT admin_calendar_sync_state() AS j`);
    return this.adminView(r[0]!.j);
  }

  /** PUT /settings/calendar-sync (If-Match, a reason, audited by the door). */
  async adminSet(ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(putSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: AdminState }[]>(Prisma.sql`
      SELECT admin_set_calendar_sync(${b.enabled}::boolean, ${b.poll_minutes}::int, ${b.push}::boolean, ${b.pull}::boolean, ${b.pull_days}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.adminView(r[0]!.j);
  }

  /** PUT /settings/calendar-sync/apps/:provider: the client secret is encrypted here, never returned, never audited. */
  async adminSetApp(providerRaw: string, raw: unknown) {
    const provider = parse(providerSchema, providerRaw);
    const b = parse(appSchema, raw);
    const enc = encryptSecret(this.key(), `app:${provider}`, Buffer.from(b.client_secret, 'utf8'));
    const r = await this.db.tx.$queryRaw<{ j: AdminState }[]>(Prisma.sql`SELECT admin_set_calendar_sync_app(${provider}::text, ${b.client_id}::text, ${enc}::text, ${b.reason}::text) AS j`);
    return this.adminView(r[0]!.j);
  }

  /** GET /me/calendar-sync: the caller's connections (tokens never returned). */
  async list(auth: AuthContext): Promise<{ items: unknown[]; enabled: boolean; providers: { provider: Provider; configured: boolean }[] }> {
    void auth;
    const r = await this.db.tx.$queryRaw<{ j: { items: unknown[] } }[]>(Prisma.sql`SELECT calendar_connections_json() AS j`);
    const st = await this.publicState();
    return {
      ...r[0]!.j,
      enabled: st.enabled,
      providers: [
        { provider: 'google', configured: st.google || !!this.config.calendar?.google },
        { provider: 'outlook', configured: st.outlook || !!this.config.calendar?.outlook },
      ],
    };
  }

  /** The binding value the browser sent back, when it has the right shape. */
  bindingFrom(req: Request): string | undefined {
    const v = parseCookie(req.headers.cookie, CAL_STATE_COOKIE);
    return v && OAUTH_SECRET_RE.test(v) ? v : undefined;
  }

  private cookieOpts(): { httpOnly: boolean; secure: boolean; sameSite: 'lax'; path: string } {
    return { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'lax', path: CAL_STATE_COOKIE_PATH };
  }

  clearBinding(res: Response): void {
    res.clearCookie(CAL_STATE_COOKIE, this.cookieOpts());
  }

  /**
   * POST /me/calendar-sync/auth/:provider: the provider authorization URL the browser is sent to. The state is random and stored hashed
   * (single use, 10 minutes); a second random value goes into an HttpOnly cookie of this browser and must come back with the callback.
   */
  async startAuth(auth: AuthContext, provider: string, res: Response): Promise<{ url: string; provider: Provider }> {
    void auth;
    if (provider !== 'google' && provider !== 'outlook') throw problems.validation([{ path: '/provider', code: 'invalid', message: 'google or outlook.' }]);
    const client = await this.client(provider, provider === 'google' ? 'primary' : 'default');
    const s = newOAuthSecrets();
    await this.db.tx.$executeRaw(Prisma.sql`SELECT calendar_oauth_state_start(${s.stateHash}::text, ${s.bindingHash}::text, ${provider}::text)`);
    res.cookie(CAL_STATE_COOKIE, s.binding, { ...this.cookieOpts(), maxAge: OAUTH_STATE_MINUTES * 60 * 1000 });
    const url = provider === 'google'
      ? (client as GoogleCalendarClient).authUrl(s.state)
      : (client as OutlookCalendarClient).authUrl(s.state);
    return { url, provider };
  }

  /**
   * GET /me/calendar-sync/callback (public: the provider redirects here). The state is taken once from the database (unknown, used, expired and
   * wrong-browser all answer 401 alike) and it names the person; the code is exchanged only after that. The tokens are stored encrypted and
   * never leave the server.
   */
  async callback(code: unknown, state: unknown, binding: string | undefined): Promise<{ provider: Provider; calendar_id: string; enabled: boolean }> {
    if (typeof code !== 'string' || code === '' || typeof state !== 'string' || state === '') throw problems.validation([{ path: '/code', code: 'required', message: 'The provider did not return a code.' }]);
    const invalid = new ProblemException(401, 'unauthorized', { detail: 'The OAuth state is not valid.' });
    if (!OAUTH_SECRET_RE.test(state)) throw invalid;
    const stateHash = sha256Hex(state);
    const bindingHash = binding ? sha256Hex(binding) : null;
    const taken = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('calendar_sync'));
      const r = await tx.$queryRaw<{ j: { user_id: string; provider: Provider } | null }[]>(Prisma.sql`SELECT calendar_oauth_state_take(${stateHash}::text, ${bindingHash}::text) AS j`);
      return r[0]?.j ?? null;
    }, { maxWait: 10_000, timeout: 30_000 });
    if (!taken) throw invalid;
    const userId = taken.user_id;
    const provider = taken.provider;
    const calendarId = provider === 'google' ? 'primary' : 'default';
    // the callback runs without a session: read the client as the owner named by the stored state
    const cfg = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...jobContext('calendar_sync'), userId });
      return this.db.runIn(tx, () => this.appCfg(provider));
    }, { maxWait: 10_000, timeout: 30_000 });
    const tokens = await this.clientFrom(provider, calendarId, cfg).exchangeCode(code);
    const expiresAt = new Date(Date.now() + tokens.expiresIn * 1000).toISOString();
    // the callback runs without a session: open the owner's context so the definer function sees the right actor
    const saved = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...jobContext('calendar_sync'), userId });
      return this.db.runIn(tx, async () => {
        // a reconnect reuses the connection (and its links): a fresh id would break the unique (user, provider, calendar) key
        const existing = await this.db.tx.$queryRaw<{ j: { items: { id: string; provider: string; calendar_id: string }[] } }[]>(
          Prisma.sql`SELECT calendar_connections_json() AS j`);
        const prior = (existing[0]?.j.items ?? []).find((c) => c.provider === provider && c.calendar_id === calendarId);
        const id = prior?.id ?? randomUUID();
        const enc = (t: string): string => (t ? encryptSecret(this.key(), id, Buffer.from(t, 'utf8')) : '');
        const r = await this.db.tx.$queryRaw<{ j: { calendar_id: string; enabled: boolean } }[]>(Prisma.sql`SELECT calendar_connection_save(${JSON.stringify({
          id, provider, calendar_id: calendarId, display_name: calendarId, access_token_enc: enc(tokens.accessToken),
          refresh_token_enc: enc(tokens.refreshToken), token_expires_at: expiresAt, enabled: true,
        })}::jsonb) AS j`);
        return r[0]!.j;
      });
    }, { maxWait: 10_000, timeout: 30_000 });
    return { provider, calendar_id: saved.calendar_id, enabled: saved.enabled };
  }

  /** DELETE /me/calendar-sync/:id: disconnects (the links go with the connection). */
  async remove(auth: AuthContext, id: string): Promise<{ items: unknown[] }> {
    void auth;
    const u = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: { items: unknown[] } }[]>(Prisma.sql`SELECT calendar_connection_delete(${u}::uuid) AS j`);
    return r[0]!.j;
  }

  /** POST /me/calendar-sync/:id/sync: one sync now, for the caller's own connection. */
  async syncNow(auth: AuthContext, id: string): Promise<{ pushed: number; pulled: number; conflicts: number; error: string | null }> {
    const u = parse(uuidSchema, id);
    const tokens = await this.tokens(u);
    if (!tokens || tokens.user_id !== auth.user.id) throw problems.notFound('The connection does not exist.');
    if (!tokens.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'The connection is disabled.' });
    const st = await this.publicState();
    if (!st.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Calendar sync is turned off.' });
    const authCtx = { user: { id: auth.user.id } } as unknown as AuthContext;
    return this.syncConnection(tokens, authCtx, { push: st.push, pull: st.pull });
  }

  // ------------------------------------------------------------------ the worker
  /** The hourly run: every enabled connection, each as its owner. Never throws. */
  async runAll(): Promise<{ connections: number; errors: number }> {
    if (this.busy) return { connections: 0, errors: 0 };
    this.busy = true;
    const out = { connections: 0, errors: 0 };
    try {
      if (!(await this.jobEnabled())) return out;
      const run = await this.runs.start('calendar_sync');
      try {
        const enabled = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('calendar_sync'));
          const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('pmis.calendar_sync')) AS ok`;
          if (!lock[0]?.ok) return [];
          return (await tx.$queryRaw<{ j: { id: string; user_id: string }[] }[]>`SELECT calendar_due_connections() AS j`)[0]?.j ?? [];
        }, { maxWait: 10_000, timeout: 30_000 });
        for (const c of enabled) {
          out.connections++;
          try {
            await this.db.client.$transaction(async (tx) => {
              await applyContext(tx, { ...jobContext('calendar_sync'), userId: c.user_id });
              await this.db.runIn(tx, async () => {
                const st = await this.publicState();
                if (!st.enabled) return;
                const tokens = await this.tokens(c.id);
                if (!tokens || !tokens.enabled) return;
                const authCtx = { user: { id: c.user_id } } as unknown as AuthContext;
                await this.syncConnection(tokens, authCtx, { push: st.push, pull: st.pull });
              });
            }, { maxWait: 10_000, timeout: 120_000 });
          } catch (e) {
            out.errors++;
            this.log.warn(`calendar sync ${c.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
          }
        }
        await this.runs.finish(run, out.errors > 0 && out.connections === 0 ? 'failed' : 'ok', out.connections, out.errors > 0 ? `${out.errors} connection(s) failed` : null, { connections: out.connections, errors: out.errors });
      } catch (e) {
        await this.runs.finish(run, 'failed', null, (e instanceof Error ? e.message.split('\n')[0] : 'failed') ?? 'failed');
        out.errors++;
      }
    } finally {
      this.busy = false;
    }
    return out;
  }

  private async jobEnabled(): Promise<boolean> {
    try {
      const r = await this.db.client.$queryRaw<{ on: boolean }[]>`SELECT job_enabled(${'calendar_sync'}) AS "on"`;
      return r[0]?.on !== false;
    } catch {
      return true;
    }
  }

  // ------------------------------------------------------------------ one connection
  private async tokens(id: string): Promise<ConnectionTokens | null> {
    const r = await this.db.tx.$queryRaw<{ j: ConnectionTokens | null }[]>(Prisma.sql`SELECT calendar_connection_tokens(${id}::uuid) AS j`);
    return r[0]?.j ?? null;
  }

  private decrypt(enc: string, id: string): string {
    if (!enc) return '';
    return decryptSecret(this.key(), id, enc).toString('utf8');
  }

  private async saveTokens(conn: ConnectionTokens, access: string, refresh: string, expiresAt: string | null, syncToken: string | null): Promise<void> {
    const enc = (t: string): string => (t ? encryptSecret(this.key(), conn.id, Buffer.from(t, 'utf8')) : '');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT calendar_connection_save(${JSON.stringify({
      id: conn.id, provider: conn.provider, calendar_id: conn.calendar_id, access_token_enc: enc(access),
      refresh_token_enc: enc(refresh), token_expires_at: expiresAt, sync_token: syncToken, enabled: true,
    })}::jsonb)`);
  }

  private async mark(id: string, syncToken: string | null, error: string | null): Promise<void> {
    await this.db.tx.$executeRaw(Prisma.sql`SELECT calendar_connection_mark(${id}::uuid, ${syncToken}::text, ${error}::text)`).catch(() => undefined);
  }

  private async loadTasks(userId: string): Promise<SyncTask[]> {
    const r = await this.db.tx.$queryRaw<{ j: SyncTask[] }[]>(Prisma.sql`SELECT calendar_sync_tasks(${userId}::uuid) AS j`);
    return r[0]?.j ?? [];
  }

  private async loadLinks(connectionId: string): Promise<SyncLink[]> {
    const r = await this.db.tx.$queryRaw<{ j: SyncLink[] }[]>(Prisma.sql`SELECT calendar_links_json(${connectionId}::uuid) AS j`);
    return r[0]?.j ?? [];
  }

  private async upsertLink(conn: ConnectionTokens, task: SyncTask, externalId: string, externalUpdatedAt: string | null): Promise<void> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT calendar_link_upsert(${conn.id}::uuid, ${task.id}::uuid, ${externalId}::text,
      ${externalUpdatedAt}::timestamptz, ${task.updated_at}::timestamptz, NULL::text)`);
  }

  /** A valid access token for one connection: the stored one, or a new one from the refresh token (saved back, encrypted). */
  private async freshAccess(conn: ConnectionTokens, client: ProviderClient): Promise<string> {
    let access = this.decrypt(conn.access_token_enc, conn.id);
    let refresh = this.decrypt(conn.refresh_token_enc, conn.id);
    const expiresAt = conn.token_expires_at ? new Date(conn.token_expires_at).getTime() : 0;
    if (!access || expiresAt - Date.now() < 5 * 60_000) {
      if (!refresh) throw new ProblemException(409, 'invalid_transition', { detail: 'The connection has no refresh token: reconnect it.' });
      const t = await client.refreshTokens(refresh);
      access = t.accessToken;
      if (t.refreshToken) refresh = t.refreshToken;
      await this.saveTokens(conn, access, refresh, new Date(Date.now() + t.expiresIn * 1000).toISOString(), conn.sync_token);
    }
    return access;
  }

  /**
   * GET /me/calendar-sync/events: the caller's own upcoming events from each connected calendar, for the My Work calendar (read only). Fetched live with
   * the caller's own tokens and never stored; empty while the sync or the pull switch is off. One calendar failing leaves the others.
   */
  async events(auth: AuthContext): Promise<{ items: { id: string; title: string; starts_on: string; ends_on: string; provider: Provider }[] }> {
    const st = await this.publicState();
    if (!st.enabled || !st.pull) return { items: [] };
    const conns = (await this.db.tx.$queryRaw<{ j: { items: { id: string; enabled: boolean }[] } }[]>(Prisma.sql`SELECT calendar_connections_json() AS j`))[0]!.j.items;
    const items: { id: string; title: string; starts_on: string; ends_on: string; provider: Provider }[] = [];
    for (const c of conns) {
      if (!c.enabled) continue;
      try {
        const tokens = await this.tokens(c.id);
        if (!tokens || tokens.user_id !== auth.user.id) continue;
        const client = await this.client(tokens.provider, tokens.calendar_id);
        const access = await this.freshAccess(tokens, client);
        for (const e of await client.listUpcoming(access, st.pull_days)) items.push({ ...e, provider: tokens.provider });
      } catch (e) {
        this.log.warn(`calendar events ${c.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
      }
    }
    return { items };
  }

  /**
   * One full sync of one connection: pull first (external changes into the tasks), then push (local changes out). A failure of one
   * task or event is recorded and never stops the rest; the connection keeps its last error for the owner to see.
   */
  private async syncConnection(conn: ConnectionTokens, auth: AuthContext, flags: { push: boolean; pull: boolean }): Promise<{ pushed: number; pulled: number; conflicts: number; error: string | null }> {
    const out = { pushed: 0, pulled: 0, conflicts: 0, error: null as string | null };
    const errors: string[] = [];
    try {
      const client = await this.client(conn.provider, conn.calendar_id);
      const access = await this.freshAccess(conn, client);
      const listed = await client.listEvents(access, conn.sync_token);
      const links = await this.loadLinks(conn.id);
      const tasks = await this.loadTasks(conn.user_id);
      // pull: external changes into the tasks (through the normal entry patch, so the workflow rules apply)
      const pull = flags.pull ? planPull(listed.events, links, tasks) : { apply: [], conflicts: [] };
      for (const a of pull.apply) {
        try {
          await this.workflow.saveEntry(auth, a.task_id, undefined, { planned_date: a.date });
          out.pulled++;
        } catch (e) {
          errors.push(`pull ${a.task_id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      out.conflicts = pull.conflicts.length;
      if (pull.conflicts.length > 0) errors.push(`${pull.conflicts.length} conflict(s): the local date wins`);
      // push: re-read, because the pull just changed tasks (and their updated_at stamps)
      const freshTasks = await this.loadTasks(conn.user_id);
      const freshLinks = await this.loadLinks(conn.id);
      const push = flags.push ? planPush(freshTasks, freshLinks) : { create: [], update: [], delete: [] };
      for (const t of push.create) {
        try {
          const created = await client.createEvent(access, t);
          await this.upsertLink(conn, t, created.id, created.updatedAt);
          out.pushed++;
        } catch (e) {
          errors.push(`push create ${t.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      for (const u of push.update) {
        try {
          const updated = await client.updateEvent(access, u.link.external_event_id, u.task);
          await this.upsertLink(conn, u.task, u.link.external_event_id, updated.updatedAt);
          out.pushed++;
        } catch (e) {
          errors.push(`push update ${u.task.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      for (const l of push.delete) {
        try {
          await client.deleteEvent(access, l.external_event_id);
          await this.db.tx.$executeRaw(Prisma.sql`SELECT calendar_link_delete(${conn.id}::uuid, ${l.task_id}::uuid)`);
          out.pushed++;
        } catch (e) {
          errors.push(`push delete ${l.task_id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      await this.mark(conn.id, listed.nextSyncToken, errors.length ? errors.slice(0, 3).join('; ') : null);
      if (errors.length > 0) out.error = errors.slice(0, 3).join('; ');
    } catch (e) {
      const msg = (e instanceof Error ? e.message.split('\n')[0] : 'failed') ?? 'failed';
      out.error = msg.slice(0, 500);
      await this.mark(conn.id, null, out.error).catch(() => undefined);
      this.log.warn(`calendar sync ${conn.id}: ${msg}`);
    }
    return out;
  }
}
