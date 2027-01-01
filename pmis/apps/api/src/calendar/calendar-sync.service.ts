import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { parseCookie } from '../auth/session.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { APP_CONFIG, AppConfig, type CalendarOAuthClient } from '../config/config';
import { vaultForConfig } from '../integrations/framework/secret-vault';
import { integrationEncKeys } from '../integrations/external-integrations.service';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { DbDoorService } from '../platform/db-door';
import { applyContext, jobContext } from '../common/context';
import { JobRunsService } from '../jobs/job-runs.service';
import {
  GOOGLE_STOP_URL, GOOGLE_WATCH_TTL_MS, OUTLOOK_SUBSCRIPTIONS_URL, OUTLOOK_SUBSCRIPTION_TTL_MS,
  calendarWebhookAddress, channelDueForRenewal, channelTokenHash, channelTokenMatches,
  googleStopBody, googleWatchBody, googleWatchUrl, newChannelToken, outlookSubscriptionBody,
  outlookSubscriptionRenewBody, outlookSubscriptionUrl, type CalendarWebhookScope,
  parseGoogleNotification, parseOutlookNotifications, type CalendarNotification,
} from './calendar-webhooks'; // 999810
import { WorkflowService } from '../workflow/workflow.service';
import {
  GoogleCalendarClient, OAUTH_SECRET_RE, OAUTH_STATE_MINUTES, OutlookCalendarClient, newOAuthSecrets, planPull, planPush, sha256Hex,
  type ProviderClient, type SyncLink, type SyncTask,
} from './calendar-providers';

const EVERY_MS = 5 * 60 * 1000; // the tick; each connection is synced when its last run is older than the poll interval of the setting
const CALLBACK_PATH = '/api/v1/me/calendar-sync/callback';
/** The binding cookie of a connect flow. Lax, not Strict: the provider sends the browser back to the callback from another site. */
export const CAL_STATE_COOKIE = 'sham_calstate';
const CAL_STATE_COOKIE_PATH = '/api/v1/me/calendar-sync';
type Provider = 'google' | 'outlook';

interface PublicState { enabled: boolean; push: boolean; pull: boolean; pull_days: number; google: boolean; outlook: boolean }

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
    private readonly door: DbDoorService,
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
    return this.config.appBaseUrl ? `${this.config.appBaseUrl.replace(/\/$/, '')}${CALLBACK_PATH}` : null;
  }

  private notConfigured(provider: Provider, why: string): ProblemException {
    return new ProblemException(409, 'calendar_not_configured', { detail: `Calendar sync for ${provider} is not available: ${why}.` });
  }

  /** Whether the sync is on (an administrator's switch, off by default and off under the export lock) and its push and pull switches. Needs a signed-in actor or a worker user context. */
  private async publicState(): Promise<PublicState> {
    const r = await this.door.queryRows<{ j: PublicState }[]>(Prisma.sql`SELECT calendar_unified_public_state() AS j`);
    return r[0]!.j;
  }

  /**
   * The OAuth client of one provider: the one an administrator entered in Settings (secret decrypted here, authenticated data `app:<provider>`),
   * else the environment client of 4252. Nothing without the administrator's switch.
   */
  private async appCfg(provider: Provider): Promise<CalendarOAuthClient> {
    if (!(await this.publicState()).enabled) throw this.notConfigured(provider, 'it is turned off');
    // One sealed envelope in the catalog kind 'calendar': the encrypted secret is
    // released to the internal (job) context only, never to a user session.
    const stored = await this.door.ownTransaction((tx) => applyContext(tx, jobContext('calendar_sync')), async () => {
      const r = await this.door.queryRows<{ j: { enabled: boolean; config: Record<string, unknown>; secret_enc: string | null } | null }[]>(
        Prisma.sql`SELECT calendar_unified_setting() AS j`);
      return r[0]?.j ?? null;
    }, { maxWait: 10_000, timeout: 30_000 });
    const clientId = stored?.config[`${provider}_client_id`];
    if (!stored?.enabled || typeof clientId !== 'string' || !clientId || !stored.secret_enc) {
      throw this.notConfigured(provider, 'no client is set up in Settings');
    }
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys) throw this.notConfigured(provider, 'the integration secret key is not configured');
    let envelope: Record<string, unknown>;
    try {
      envelope = JSON.parse(vaultForConfig(this.config).decrypt('calendar', stored.secret_enc)) as Record<string, unknown>;
    } catch {
      throw this.notConfigured(provider, 'the stored client secret cannot be read');
    }
    const secret = envelope[`${provider}_oauth_client_secret`];
    if (typeof secret !== 'string' || !secret) throw this.notConfigured(provider, 'no client secret is set up in Settings');
    const redirectUri = this.redirectUri();
    if (!redirectUri) throw this.notConfigured(provider, 'the public address of the workspace is not set');
    return { clientId, clientSecret: secret, redirectUri };
  }

  private clientFrom(provider: Provider, calendarId: string, cfg: CalendarOAuthClient): ProviderClient {
    // Pinned HTTPS only (SSRF/DNS-rebinding): resolve once, public addresses only,
    // redirects never followed — the same transport the shared calendar uses.
    const pinned = (async (url: string, init: RequestInit = {}) => {
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: init.method ?? 'GET', headers,
        body: typeof init.body === 'string' ? init.body : undefined,
        timeoutMs: 15_000, maxResponseBytes: 25 * 1024 * 1024,
      });
      const text = res.body.toString('utf8');
      return { status: res.status, ok: res.status >= 200 && res.status < 300,
        json: async () => JSON.parse(text) as Record<string, unknown>, text: async () => text };
    }) as unknown as typeof fetch;
    return provider === 'google'
      ? new GoogleCalendarClient(cfg, calendarId, pinned)
      : new OutlookCalendarClient(cfg, calendarId, pinned);
  }

  private async client(provider: Provider, calendarId: string): Promise<ProviderClient> {
    return this.clientFrom(provider, calendarId, await this.appCfg(provider));
  }

  /** GET /me/calendar-sync: the caller's connections (tokens never returned). */
  async list(auth: AuthContext): Promise<{ items: unknown[]; enabled: boolean; providers: { provider: Provider; configured: boolean }[] }> {
    void auth;
    const r = await this.door.queryRows<{ j: { items: unknown[] } }[]>(Prisma.sql`SELECT calendar_connections_json() AS j`);
    const st = await this.publicState();
    return {
      ...r[0]!.j,
      enabled: st.enabled,
      providers: [
        { provider: 'google', configured: st.google },
        { provider: 'outlook', configured: st.outlook },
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
    await this.door.execute(Prisma.sql`SELECT calendar_oauth_state_start(${s.stateHash}::text, ${s.bindingHash}::text, ${provider}::text)`);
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
    const taken = await this.door.ownTransaction((tx) => applyContext(tx, jobContext('calendar_sync')), async () => {
      const r = await this.door.queryRows<{ j: { user_id: string; provider: Provider } | null }[]>(Prisma.sql`SELECT calendar_oauth_state_take(${stateHash}::text, ${bindingHash}::text) AS j`);
      return r[0]?.j ?? null;
    }, { maxWait: 10_000, timeout: 30_000 });
    if (!taken) throw invalid;
    const userId = taken.user_id;
    const provider = taken.provider;
    const calendarId = provider === 'google' ? 'primary' : 'default';
    // the callback runs without a session: read the client as the owner named by the stored state
    const cfg = await this.door.ownTransaction((tx) => applyContext(tx, { ...jobContext('calendar_sync'), userId }), async () => {
      return this.appCfg(provider);
    }, { maxWait: 10_000, timeout: 30_000 });
    const tokens = await this.clientFrom(provider, calendarId, cfg).exchangeCode(code);
    const expiresAt = new Date(Date.now() + tokens.expiresIn * 1000).toISOString();
    // the callback runs without a session: open the owner's context so the definer function sees the right actor
    const saved = await this.door.ownTransaction((tx) => applyContext(tx, { ...jobContext('calendar_sync'), userId }), async () => {
      return (async () => {
        // a reconnect reuses the connection (and its links): a fresh id would break the unique (user, provider, calendar) key
        const existing = await this.door.queryRows<{ j: { items: { id: string; provider: string; calendar_id: string }[] } }[]>(
          Prisma.sql`SELECT calendar_connections_json() AS j`);
        const prior = (existing[0]?.j.items ?? []).find((c) => c.provider === provider && c.calendar_id === calendarId);
        const id = prior?.id ?? randomUUID();
        const enc = (t: string): string => (t ? encryptSecret(this.key(), id, Buffer.from(t, 'utf8')) : '');
        const r = await this.door.queryRows<{ j: { calendar_id: string; enabled: boolean } }[]>(Prisma.sql`SELECT calendar_connection_save(${JSON.stringify({
          id, provider, calendar_id: calendarId, display_name: calendarId, access_token_enc: enc(tokens.accessToken),
          refresh_token_enc: enc(tokens.refreshToken), token_expires_at: expiresAt, enabled: true,
        })}::jsonb) AS j`);
        return r[0]!.j;
      })();
    }, { maxWait: 10_000, timeout: 30_000 });
    // Provider push channel for this connection (999810): registered now
    // and renewed by the worker; a failure never blocks the connect flow,
    // the scheduled pull remains the fallback.
    await this.door.ownTransaction((tx) => applyContext(tx, { ...jobContext('calendar_sync'), userId }), async () => {
      const conns = await this.door.queryRows<{ j: { items: { id: string; provider: string; calendar_id: string }[] } }[]>(
        Prisma.sql`SELECT calendar_connections_json() AS j`);
      const mine = (conns[0]?.j.items ?? []).find((c) => c.provider === provider && c.calendar_id === calendarId);
      if (mine) {
        const tokens = await this.tokens(mine.id);
        if (tokens) await this.webhookEnsure(tokens);
      }
    }, { maxWait: 10_000, timeout: 30_000 }).catch((e: unknown) =>
      this.log.warn(`calendar webhook register failed: ${e instanceof Error ? e.message : 'error'}`));
    return { provider, calendar_id: saved.calendar_id, enabled: saved.enabled };
  }

  /** DELETE /me/calendar-sync/connections/:id: disconnects (the links go with the connection). */
  async remove(auth: AuthContext, id: string): Promise<{ items: unknown[] }> {
    const u = parse(uuidSchema, id);
    const tokens = await this.tokens(u).catch((e: unknown) => { this.log.warn(`calendar connection token load on disconnect failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return null; });
    if (tokens && tokens.user_id === auth.user.id) {
      await this.webhookStopAll(tokens).catch((e: unknown) => { this.log.warn(`calendar webhook stop on disconnect failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
    }
    const r = await this.door.queryRows<{ j: { items: unknown[] } }[]>(Prisma.sql`SELECT calendar_connection_delete(${u}::uuid) AS j`);
    return r[0]!.j;
  }

  /** POST /me/calendar-sync/connections/:id/sync: one sync now, for the caller's own connection. */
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
        const enabled = await this.door.ownTransaction((tx) => applyContext(tx, jobContext('calendar_sync')), async () => {
          const lock = await this.door.queryRows<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('pmis.calendar_sync')) AS ok`;
          if (!lock[0]?.ok) return [];
          return (await this.door.queryRows<{ j: { id: string; user_id: string }[] }[]>`SELECT calendar_due_connections() AS j`)[0]?.j ?? [];
        }, { maxWait: 10_000, timeout: 30_000 });
        for (const c of enabled) {
          out.connections++;
          try {
            await this.door.ownTransaction((tx) => applyContext(tx, { ...jobContext('calendar_sync'), userId: c.user_id }), async () => {
              await (async () => {
                const st = await this.publicState();
                if (!st.enabled) return;
                const tokens = await this.tokens(c.id);
                if (!tokens || !tokens.enabled) return;
                const authCtx = { user: { id: c.user_id } } as unknown as AuthContext;
                await this.webhookEnsure(tokens).catch((e: unknown) =>
                  this.log.warn(`calendar webhook renew failed: ${e instanceof Error ? e.message : 'error'}`));
                await this.syncConnection(tokens, authCtx, { push: st.push, pull: st.pull });
              })();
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
      const r = await this.door.queryRows<{ on: boolean }[]>`SELECT job_enabled(${'calendar_sync'}) AS "on"`;
      return r[0]?.on !== false;
    } catch {
      return true;
    }
  }

  // ------------------------------------------------------------------ one connection
  private async tokens(id: string): Promise<ConnectionTokens | null> {
    const r = await this.door.queryRows<{ j: ConnectionTokens | null }[]>(Prisma.sql`SELECT calendar_connection_tokens(${id}::uuid) AS j`);
    return r[0]?.j ?? null;
  }

  private decrypt(enc: string, id: string): string {
    if (!enc) return '';
    return decryptSecret(this.key(), id, enc).toString('utf8');
  }

  private async saveTokens(conn: ConnectionTokens, access: string, refresh: string, expiresAt: string | null, syncToken: string | null): Promise<void> {
    const enc = (t: string): string => (t ? encryptSecret(this.key(), conn.id, Buffer.from(t, 'utf8')) : '');
    await this.door.queryRows(Prisma.sql`SELECT calendar_connection_save(${JSON.stringify({
      id: conn.id, provider: conn.provider, calendar_id: conn.calendar_id, access_token_enc: enc(access),
      refresh_token_enc: enc(refresh), token_expires_at: expiresAt, sync_token: syncToken, enabled: true,
    })}::jsonb)`);
  }

  private async outbox(key: string, event: string, subject: Record<string, unknown>, ok: boolean | null, error?: string): Promise<void> {
    try {
      if (ok === null) {
        await this.door.queryRows(Prisma.sql`SELECT calendar_outbox_enqueue(${key}::text, ${event}::text, ${JSON.stringify(subject)}::jsonb) AS j`);
      } else {
        await this.door.queryRows(Prisma.sql`SELECT calendar_outbox_mark(${key}::text, ${ok}::boolean, ${error ?? null}::text) AS j`);
      }
    } catch (e) {
      this.log.warn(`calendar outbox ${key}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
    }
  }

  private async mark(id: string, syncToken: string | null, error: string | null): Promise<void> {
    await this.door.execute(Prisma.sql`SELECT calendar_connection_mark(${id}::uuid, ${syncToken}::text, ${error}::text)`).catch((e: unknown) => { this.log.warn(`calendar connection mark failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
  }

  private async loadTasks(userId: string): Promise<SyncTask[]> {
    const r = await this.door.queryRows<{ j: SyncTask[] }[]>(Prisma.sql`SELECT calendar_sync_tasks(${userId}::uuid) AS j`);
    return r[0]?.j ?? [];
  }

  private async loadLinks(connectionId: string): Promise<SyncLink[]> {
    const r = await this.door.queryRows<{ j: SyncLink[] }[]>(Prisma.sql`SELECT calendar_links_json(${connectionId}::uuid) AS j`);
    return r[0]?.j ?? [];
  }

  private async upsertLink(conn: ConnectionTokens, task: SyncTask, externalId: string, externalUpdatedAt: string | null): Promise<void> {
    await this.door.queryRows(Prisma.sql`SELECT calendar_link_upsert(${conn.id}::uuid, ${task.id}::uuid, ${externalId}::text,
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
    const conns = (await this.door.queryRows<{ j: { items: { id: string; enabled: boolean }[] } }[]>(Prisma.sql`SELECT calendar_connections_json() AS j`))[0]!.j.items;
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

  // ---- Provider push notifications (999810, package 37) ----
  // Google watch channel / Graph subscription per connection. The token is
  // random per registration, stored hashed only; a verified notification
  // runs the existing syncConnection pull (mapping + conflict unchanged).

  private async webhookChannels(connectionId: string): Promise<Record<string, unknown>[]> {
    const scope: CalendarWebhookScope = 'user';
    const r = await this.door.queryRows<{ j: { items: Record<string, unknown>[] } }[]>(
      Prisma.sql`SELECT calendar_webhook_channels_list(${scope}::text, ${connectionId}::uuid) AS j`);
    return r[0]?.j.items ?? [];
  }

  private async webhookStopRemote(tokens: ConnectionTokens, access: string, c: Record<string, unknown>): Promise<void> {
    const client = await this.client(tokens.provider, tokens.calendar_id);
    void client;
    const pinned = this.pinnedFetch();
    if (tokens.provider === 'google') {
      await pinned(GOOGLE_STOP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` },
        body: JSON.stringify(googleStopBody(String(c.channel_id), String(c.resource_id ?? ''))),
      });
    } else {
      await pinned(outlookSubscriptionUrl(String(c.channel_id)), {
        method: 'DELETE', headers: { Authorization: `Bearer ${access}` },
      });
    }
  }

  /** Pinned-HTTPS fetch for provider calls (same transport as sync). */
  private pinnedFetch(): (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; json: () => Promise<Record<string, unknown>> }> {
    return async (url, init = {}) => {
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
        timeoutMs: 15_000, maxResponseBytes: 1_000_000,
      });
      const text = res.body.toString('utf8');
      return {
        status: res.status, ok: res.status >= 200 && res.status < 300,
        json: async () => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; } },
      };
    };
  }

  async webhookStopAll(tokens: ConnectionTokens): Promise<void> {
    const channels = await this.webhookChannels(tokens.id).catch((e: unknown) => { this.log.warn(`calendar webhook channel list on stop-all failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return []; });
    if (channels.length) {
      const client = await this.client(tokens.provider, tokens.calendar_id).catch((e: unknown) => { this.log.warn(`calendar provider client load on webhook stop-all failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return null; });
      const access = client ? await this.freshAccess(tokens, client).catch((e: unknown) => { this.log.warn(`calendar access token on webhook stop-all failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return ''; }) : '';
      if (access) {
        for (const c of channels) await this.webhookStopRemote(tokens, access, c).catch((e: unknown) => { this.log.warn(`calendar webhook remote stop failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
      }
    }
    await this.door.queryRows(
      Prisma.sql`SELECT calendar_webhook_channels_delete('user'::text, ${tokens.id}::uuid) AS j`);
  }

  /** Register/renew this connection's channel when due. Never blocks sync. */
  async webhookEnsure(tokens: ConnectionTokens): Promise<{ ok: boolean; error?: string }> {
    const address = calendarWebhookAddress(this.config.appBaseUrl);
    if (!address) return { ok: false, error: 'public address is not set; pull only' };
    const st = await this.publicState();
    if (!st.enabled || !st.pull) return { ok: false, error: 'calendar sync is off' };
    const channels = (await this.webhookChannels(tokens.id))
      .filter((c) => c.provider === tokens.provider && c.status === 'active');
    const current = channels[0];
    if (current && !channelDueForRenewal(typeof current.expiration === 'string' ? current.expiration : null)) {
      return { ok: true };
    }
    const client = await this.client(tokens.provider, tokens.calendar_id);
    const access = await this.freshAccess(tokens, client);
    const pinned = this.pinnedFetch();
    // Graph subscriptions renew in place (PATCH expirationDateTime): the
    // channel id and clientState stay, only the stored expiration moves.
    // A refused renewal falls through to a fresh registration below.
    if (tokens.provider === 'outlook' && current) {
      const renewBody = outlookSubscriptionRenewBody();
      const res = await pinned(outlookSubscriptionUrl(String(current.channel_id)), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` },
        body: JSON.stringify(renewBody),
      }).catch((e: unknown) => { this.log.warn(`calendar Graph subscription renewal failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return null; });
      if (res?.ok) {
        const data = await res.json();
        const expiration = typeof data.expirationDateTime === 'string'
          ? data.expirationDateTime : String(renewBody.expirationDateTime);
        await this.door.queryRows(Prisma.sql`SELECT calendar_webhook_channel_renew(
          ${String(current.channel_id)}::text, ${expiration}::timestamptz) AS j`);
        return { ok: true };
      }
    }
    const channelToken = newChannelToken();
    let channelId = tokens.provider === 'google' ? randomUUID() : '';
    let resourceId: string | null = null;
    let expiration: string;
    if (tokens.provider === 'google') {
      const res = await pinned(googleWatchUrl(tokens.calendar_id), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` },
        body: JSON.stringify(googleWatchBody(channelId, address, channelToken)),
      });
      if (!res.ok) return { ok: false, error: `Google watch registration answered ${res.status}` };
      const data = await res.json();
      resourceId = typeof data.resourceId === 'string' ? data.resourceId : null;
      const expMs = typeof data.expiration === 'string' ? Number(data.expiration) : NaN;
      expiration = Number.isFinite(expMs) ? new Date(expMs).toISOString()
        : new Date(Date.now() + GOOGLE_WATCH_TTL_MS).toISOString();
    } else {
      const res = await pinned(OUTLOOK_SUBSCRIPTIONS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` },
        body: JSON.stringify(outlookSubscriptionBody('/me/events', address, channelToken)),
      });
      if (!res.ok) return { ok: false, error: `Graph subscription registration answered ${res.status}` };
      const data = await res.json();
      channelId = typeof data.id === 'string' ? data.id : '';
      if (!channelId) return { ok: false, error: 'Graph returned no subscription id' };
      expiration = typeof data.expirationDateTime === 'string' ? data.expirationDateTime
        : new Date(Date.now() + OUTLOOK_SUBSCRIPTION_TTL_MS).toISOString();
    }
    await this.door.queryRows(Prisma.sql`SELECT calendar_webhook_channel_save(${JSON.stringify({
      provider: tokens.provider, scope: 'user', connection_id: tokens.id,
      owner_user_id: tokens.user_id, calendar_id: tokens.calendar_id,
      channel_id: channelId, resource_id: resourceId,
      client_state_hash: channelTokenHash(channelToken), expiration, status: 'active',
    })}::jsonb) AS j`);
    for (const oldChannel of channels) {
      if (oldChannel.channel_id === channelId) continue;
      await this.webhookStopRemote(tokens, access, oldChannel).catch((e: unknown) => { this.log.warn(`calendar replaced webhook remote stop failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
      await this.door.queryRows(
        Prisma.sql`SELECT calendar_webhook_channel_delete(${String(oldChannel.channel_id)}::text) AS j`)
        .catch((e: unknown) => { this.log.warn(`calendar replaced webhook channel delete failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
    }
    return { ok: true };
  }

  /**
   * One provider notification delivery (public door): parse, verify the
   * channel token against the stored hash (constant-time channelTokenMatches
   * here, re-verified in the database record door, deduped in sync_events),
   * then run the existing pull for the named scope. Shared-scope pulls are
   * delegated to the external-integrations service by the controller.
   */
  async webhookNotifications(
    headers: Record<string, string | string[] | undefined>, body: unknown,
  ): Promise<{ notifications: CalendarNotification[]; recorded: Record<string, unknown>[] }> {
    const google = parseGoogleNotification(headers);
    const notifications = google ? [google] : parseOutlookNotifications(body);
    const recorded: Record<string, unknown>[] = [];
    for (const n of notifications) {
      const r = await this.door.ownTransaction((tx) => applyContext(tx, jobContext('calendar_sync')), async () => {
        const hashRows = await this.door.queryRows<{ h: string | null }[]>(
          Prisma.sql`SELECT calendar_webhook_channel_hash(${n.channel_id}::text) AS h`);
        const storedHash = hashRows[0]?.h ?? '';
        if (!channelTokenMatches(n.token, storedHash)) throw new Error('unauthorized');
        const rows = await this.door.queryRows<{ j: Record<string, unknown> }[]>(
          Prisma.sql`SELECT calendar_webhook_notification_record(${n.channel_id}::text,
            ${channelTokenHash(n.token)}::text, ${n.dedup_key}::text, ${n.resource_state}::text) AS j`);
        return rows[0]!.j;
      }, { maxWait: 10_000, timeout: 30_000 });
      recorded.push(r);
      if (r.duplicate === true) continue;
      if (r.scope === 'user' && typeof r.connection_id === 'string' && typeof r.owner_user_id === 'string') {
        const ownerId = r.owner_user_id;
        const connectionId = r.connection_id;
        await this.door.ownTransaction((tx) => applyContext(tx, { ...jobContext('calendar_sync'), userId: ownerId }), async () => {
          const st = await this.publicState();
          if (!st.enabled) return;
          const tokens = await this.tokens(connectionId);
          if (!tokens || !tokens.enabled) return;
          const authCtx = { user: { id: ownerId } } as unknown as AuthContext;
          await this.syncConnection(tokens, authCtx, { push: st.push, pull: st.pull });
        }, { maxWait: 10_000, timeout: 120_000 });
      }
    }
    return { notifications, recorded };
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
        const boxKey = `user:${conn.id}:${t.id}:create:${t.updated_at}`;
        await this.outbox(boxKey, 'calendar_user_push', { connection_id: conn.id, task_id: t.id }, null);
        try {
          const created = await client.createEvent(access, t);
          await this.outbox(boxKey, 'calendar_user_push', {}, true);
          await this.upsertLink(conn, t, created.id, created.updatedAt);
          out.pushed++;
        } catch (e) {
          await this.outbox(boxKey, 'calendar_user_push', {}, false, e instanceof Error ? e.message : 'failed');
          errors.push(`push create ${t.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      for (const u of push.update) {
        const boxKey = `user:${conn.id}:${u.task.id}:update:${u.task.updated_at}`;
        await this.outbox(boxKey, 'calendar_user_push', { connection_id: conn.id, task_id: u.task.id }, null);
        try {
          const updated = await client.updateEvent(access, u.link.external_event_id, u.task);
          await this.outbox(boxKey, 'calendar_user_push', {}, true);
          await this.upsertLink(conn, u.task, u.link.external_event_id, updated.updatedAt);
          out.pushed++;
        } catch (e) {
          await this.outbox(boxKey, 'calendar_user_push', {}, false, e instanceof Error ? e.message : 'failed');
          errors.push(`push update ${u.task.id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      for (const l of push.delete) {
        const boxKey = `user:${conn.id}:${l.task_id}:delete:${l.external_event_id}`;
        await this.outbox(boxKey, 'calendar_user_push', { connection_id: conn.id, task_id: l.task_id }, null);
        try {
          await client.deleteEvent(access, l.external_event_id);
          await this.outbox(boxKey, 'calendar_user_push', {}, true);
          await this.door.execute(Prisma.sql`SELECT calendar_link_delete(${conn.id}::uuid, ${l.task_id}::uuid)`);
          out.pushed++;
        } catch (e) {
          await this.outbox(boxKey, 'calendar_user_push', {}, false, e instanceof Error ? e.message : 'failed');
          errors.push(`push delete ${l.task_id}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        }
      }
      await this.mark(conn.id, listed.nextSyncToken, errors.length ? errors.slice(0, 3).join('; ') : null);
      if (errors.length > 0) out.error = errors.slice(0, 3).join('; ');
    } catch (e) {
      const msg = (e instanceof Error ? e.message.split('\n')[0] : 'failed') ?? 'failed';
      out.error = msg.slice(0, 500);
      await this.mark(conn.id, null, out.error).catch((e: unknown) => { this.log.warn(`calendar connection error mark failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
      this.log.warn(`calendar sync ${conn.id}: ${msg}`);
    }
    return out;
  }
}
