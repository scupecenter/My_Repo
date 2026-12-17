import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from '../generated/prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../logs/job-runs.service";
import { addDays, providerFor, ProviderError, type CalendarProvider, type CalendarProviderName, type PulledEvent } from "./calendar-sync.providers";
import { calendarEventsQuerySchema, calendarProviderSchema, calendarSyncAppSchema, calendarSyncClearSchema, calendarSyncPutSchema } from "./calendar-sync.schema";

const EVERY_MS = 60_000;
const STATE_TTL_MS = 10 * 60_000;
const MAX_PUSH = 100;
const MAX_REMOVE = 100;
const CALLBACK_PATH = "/api/v1/me/calendar-sync/callback";

interface Claimed {
  account_id: string;
  user_id: string;
  provider: CalendarProviderName;
  refresh_enc: string;
  calendar_ext_id: string | null;
  client_id: string;
  client_secret_enc: string;
  push: boolean;
  pull: boolean;
  pull_days: number;
  meetings: boolean;
  invitees: boolean;
  reminder_minutes: number;
}
interface WorkMeeting {
  meeting_id: string; title: string; starts_at: string; ends_at: string; description: string | null;
  location: string | null; hash: string; organizer: boolean;
  attendees: { email: string; name: string | null; optional: boolean }[];
}
interface Work {
  tasks: { task_id: string; date: string; title: string; hash: string }[];
  meetings: WorkMeeting[];
  links: { entity_type: string; entity_id: string; external_id: string; hash: string }[];
}
interface StateJson {
  version: number;
  [k: string]: unknown;
}

/**
 * N-087 (contract 0.15.1620): two-way calendar sync with Google and Outlook. Off until an admin turns it on in Settings, SLA and time, Calendar. The OAuth client
 * secret and each refresh token are encrypted with the existing key (AES-256-GCM; the authenticated data names the owner) and are never returned or logged.
 * Provider changes are polled (no public webhook). The workspace wins: inbound events are shown read only and never write a task.
 */
@Injectable()
export class CalendarSyncService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("calendar_sync");
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<unknown> | null = null;
  /** A test replaces this to answer for the providers. */
  providers: (name: CalendarProviderName) => CalendarProvider = (name) => providerFor(name);

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.processDue(), EVERY_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  private redirectUri(): string | null {
    return this.config.appBaseUrl ? `${this.config.appBaseUrl}${CALLBACK_PATH}` : null;
  }

  // ------------------------------------------------------------------ admin
  private adminView(j: StateJson) {
    return { ...j, redirect_uri: this.redirectUri() };
  }

  /** GET /settings/calendar-sync */
  async adminState() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>`SELECT admin_calendar_sync_state() AS j`;
    return this.adminView(r[0]!.j);
  }

  /** PUT /settings/calendar-sync */
  async adminSet(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(calendarSyncPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>(Prisma.sql`
      SELECT admin_set_calendar_sync(${b.enabled}::boolean, ${b.poll_minutes}::int, ${b.push}::boolean, ${b.pull}::boolean, ${b.pull_days}::int, ${b.meetings}::boolean, ${b.invitees}::boolean, ${b.reminder_minutes}::int, ${b.reason}::text, ${version}::int) AS j`);
    return this.adminView(r[0]!.j);
  }

  /** PUT /settings/calendar-sync/apps/:provider */
  async adminSetApp(providerRaw: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const provider = parse(calendarProviderSchema, providerRaw);
    const b = parse(calendarSyncAppSchema, raw);
    const enc = encryptSecret(this.key(), `app:${provider}`, Buffer.from(b.client_secret, "utf8"));
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>(Prisma.sql`
      SELECT admin_set_calendar_sync_app(${provider}::text, ${b.client_id}::text, ${enc}::text, ${b.reason}::text) AS j`);
    return this.adminView(r[0]!.j);
  }

  /** DELETE /settings/calendar-sync/apps/:provider: clear the client (set it again to rotate the secret). */
  async adminClearApp(providerRaw: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const provider = parse(calendarProviderSchema, providerRaw);
    const b = parse(calendarSyncClearSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: StateJson }[]>(Prisma.sql`SELECT admin_clear_calendar_sync_app(${provider}::text, ${b.reason}::text) AS j`);
    return this.adminView(r[0]!.j);
  }

  /** POST /settings/calendar-sync/apps/:provider/test: is this provider ready to activate? Checks only; no secret leaves. */
  async adminTest(providerRaw: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const provider = parse(calendarProviderSchema, providerRaw);
    const checks = { configured: false, secret_ok: false, redirect_ok: this.redirectUri() !== null, provider_ok: false, enabled: false };
    let code: string | null = null;
    try {
      const st = await this.adminState();
      checks.enabled = st.enabled === true;
    } catch { /* state read is best effort for the test */ }
    const r = await this.db.tx.$queryRaw<{ j: { client_id: string; client_secret_enc: string } | null }[]>(Prisma.sql`SELECT calendar_sync_app_get_any(${provider}::text) AS j`);
    const app = r[0]?.j;
    if (app) {
      checks.configured = true;
      try { decryptSecret(this.key(), `app:${provider}`, app.client_secret_enc); checks.secret_ok = true; } catch { code = "secret"; }
    } else code = "not_configured";
    try { await this.providers(provider).probe(); checks.provider_ok = true; }
    catch (e) { code = code ?? (e instanceof ProviderError ? `provider_${e.http ?? 0}` : "provider"); }
    const ok = checks.configured && checks.secret_ok && checks.redirect_ok && checks.provider_ok;
    await this.db.tx.$queryRaw(Prisma.sql`SELECT calendar_sync_test_record(${provider}::text, ${ok}::boolean, ${code}::text)`).catch(() => undefined);
    return { provider, ok, checks, code, redirect_uri: this.redirectUri() };
  }

  // ------------------------------------------------------------------ a person's own doors
  /** GET /me/calendar-sync */
  async myState() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT calendar_sync_my_state() AS j`;
    return r[0]!.j;
  }

  /** GET /me/calendar-sync/events */
  async myEvents(rawQuery: unknown) {
    const q = parse(calendarEventsQuerySchema, rawQuery ?? {});
    const from = q.from ?? null, to = q.to ?? null;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT calendar_sync_my_events(${from}::date, ${to}::date) AS j`);
    return { items: r[0]!.j };
  }

  /** POST /me/calendar-sync/:provider/connect: the address of the provider's own consent page. */
  async connect(auth: AuthContext, providerRaw: string) {
    const provider = parse(calendarProviderSchema, providerRaw);
    const app = await this.appOf(provider);
    const redirect = this.redirectUri();
    if (!redirect) throw problems.badRequest("The public address of the workspace (APP_BASE_URL) is not set.");
    const url = this.providers(provider).authUrl(app.client_id, redirect, this.signState(auth.user.id, provider));
    return { url };
  }

  /** GET /me/calendar-sync/callback: the browser comes back from the provider with a code. A signed, short-lived state ties it to the person who started it. Returns where to send the browser. */
  async callback(auth: AuthContext, query: Record<string, unknown>): Promise<string> {
    const back = (r: string) => `${this.config.appBaseUrl ?? ""}/profile?calendar_sync=${r}#calendar-sync`;
    const state = typeof query.state === "string" ? this.readState(query.state) : null;
    if (!state || state.u !== auth.user.id) return back("failed");
    if (typeof query.error === "string" || typeof query.code !== "string" || query.code.length === 0 || query.code.length > 2000) return back("declined");
    const redirect = this.redirectUri();
    if (!redirect) return back("failed");
    try {
      const app = await this.appOf(state.p);
      const secret = decryptSecret(this.key(), `app:${state.p}`, app.client_secret_enc).toString("utf8");
      const tok = await this.providers(state.p).exchange(app.client_id, secret, redirect, query.code);
      if (!tok.refresh) return back("failed");
      const enc = encryptSecret(this.key(), `${auth.user.id}:${state.p}`, Buffer.from(tok.refresh, "utf8"));
      const label = auth.user.email;
      await this.db.tx.$queryRaw(Prisma.sql`SELECT calendar_sync_account_save(${state.p}::text, ${label}::text, ${enc}::text)`);
      return back("connected");
    } catch (e) {
      this.log.warn(`calendar connect failed: ${e instanceof ProviderError ? e.code : "error"}`);
      return back("failed");
    }
  }

  /** DELETE /me/calendar-sync/:provider */
  async disconnect(providerRaw: string) {
    const provider = parse(calendarProviderSchema, providerRaw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT calendar_sync_account_remove(${provider}::text) AS j`);
    return r[0]!.j;
  }

  private async myClaimed(provider: CalendarProviderName): Promise<Claimed> {
    const r = await this.db.tx.$queryRaw<{ j: Claimed | null }[]>(Prisma.sql`SELECT calendar_sync_my_account(${provider}::text) AS j`);
    const j = r[0]?.j;
    if (!j) throw problems.notFound("This calendar is not connected.");
    return j;
  }

  /** POST /me/calendar-sync/:provider/test: my refresh token still works and the provider answers. */
  async myTest(auth: AuthContext, providerRaw: string) {
    const provider = parse(calendarProviderSchema, providerRaw);
    const c = await this.myClaimed(provider);
    if (c.user_id !== auth.user.id) throw problems.notFound("This calendar is not connected.");
    try {
      const secret = decryptSecret(this.key(), `app:${provider}`, c.client_secret_enc).toString("utf8");
      const refresh = decryptSecret(this.key(), `${c.user_id}:${provider}`, c.refresh_enc).toString("utf8");
      const prov = this.providers(provider);
      const tok = await prov.refresh(c.client_id, secret, refresh);
      await prov.probeAccount(tok.access);
      return { provider, ok: true, code: null, checked_at: new Date().toISOString() };
    } catch (e) {
      return { provider, ok: false, code: e instanceof ProviderError ? (e.code === "auth" ? "auth" : `request_${e.http ?? 0}`) : "internal", checked_at: new Date().toISOString() };
    }
  }

  /** POST /me/calendar-sync/:provider/sync: sync my calendar now instead of waiting for the poll. */
  async syncNow(auth: AuthContext, providerRaw: string) {
    const provider = parse(calendarProviderSchema, providerRaw);
    const c = await this.myClaimed(provider);
    if (c.user_id !== auth.user.id) throw problems.notFound("This calendar is not connected.");
    const error = await this.syncOne(c);
    return { provider, ok: error === null, code: error, synced_at: new Date().toISOString() };
  }

  private async appOf(provider: CalendarProviderName): Promise<{ client_id: string; client_secret_enc: string }> {
    const r = await this.db.tx.$queryRaw<{ j: { client_id: string; client_secret_enc: string } | null }[]>(Prisma.sql`SELECT calendar_sync_app_get(${provider}::text) AS j`);
    const j = r[0]?.j;
    if (!j) throw problems.notFound("Calendar sync is not turned on for this provider.");
    return j;
  }

  private signState(userId: string, provider: CalendarProviderName): string {
    const payload = Buffer.from(JSON.stringify({ u: userId, p: provider, e: Date.now() + STATE_TTL_MS, n: randomBytes(8).toString("hex") })).toString("base64url");
    return `${payload}.${this.mac(payload)}`;
  }

  private readState(s: string): { u: string; p: CalendarProviderName } | null {
    const [payload, sig] = s.split(".");
    if (!payload || !sig) return null;
    const want = Buffer.from(this.mac(payload)), got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; p?: unknown; e?: unknown };
      if (typeof j.u !== "string" || typeof j.e !== "number" || j.e < Date.now()) return null;
      const p = calendarProviderSchema.safeParse(j.p);
      return p.success ? { u: j.u, p: p.data } : null;
    } catch {
      return null;
    }
  }

  private mac(payload: string): string {
    return createHmac("sha256", this.key()).update(`calendar-sync-state:${payload}`).digest("base64url");
  }

  // ------------------------------------------------------------------ the worker
  /** Syncs the accounts that are due. One job_runs row (`calendar_sync`) per run that had something to do. Never throws. */
  processDue(): Promise<{ claimed: number; ok: number; failed: number }> {
    if (this.busy) return this.busy as Promise<{ claimed: number; ok: number; failed: number }>;
    const p = this.drain().finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(): Promise<{ claimed: number; ok: number; failed: number }> {
    const out = { claimed: 0, ok: 0, failed: 0 };
    let claimed: Claimed[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("calendar_sync"));
        return tx.$queryRaw<Claimed[]>(Prisma.sql`
          SELECT o_account_id::text AS account_id, o_user_id::text AS user_id, o_provider AS provider, o_refresh_enc AS refresh_enc, o_calendar_ext_id AS calendar_ext_id,
                 o_client_id AS client_id, o_client_secret_enc AS client_secret_enc, o_push AS push, o_pull AS pull, o_pull_days AS pull_days, o_meetings AS meetings, o_invitees AS invitees, o_reminder_minutes AS reminder_minutes
            FROM calendar_sync_claim(5::int)`);
      });
    } catch (e) {
      this.log.warn(`calendar sync claim failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const run = await this.runs.start("calendar_sync");
    for (const c of claimed) {
      const err = await this.syncOne(c);
      if (err) out.failed++;
      else out.ok++;
    }
    await this.runs.finish(run, out.failed > 0 && out.ok === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} calendar(s) not synced` : null, { ok: out.ok, failed: out.failed });
    return out;
  }

  /** One account. Returns an error code, or null. A failure is written to the account row (a short code, never a token or a body).
   * Pull first, then push: a provider-side edit of a copy (conflict) is overwritten by the push (the workspace wins), and an
   * outside event that is only the invite copy of a workspace meeting is not shown twice (dedup). */
  async syncOne(c: Claimed): Promise<string | null> {
    let calendar: string | null = null, status: string | null = null, error: string | null = null, refreshEnc: string | null = null;
    const pushed: { entity_type: string; entity_id: string; external_id: string; hash: string }[] = [];
    const removed: { entity_type: string; entity_id: string }[] = [];
    let events: PulledEvent[] = [], pulled = false;
    try {
      const key = this.key();
      const secret = decryptSecret(key, `app:${c.provider}`, c.client_secret_enc).toString("utf8");
      const refresh = decryptSecret(key, `${c.user_id}:${c.provider}`, c.refresh_enc).toString("utf8");
      const prov = this.providers(c.provider);
      const tok = await prov.refresh(c.client_id, secret, refresh);
      if (tok.refresh && tok.refresh !== refresh) refreshEnc = encryptSecret(key, `${c.user_id}:${c.provider}`, Buffer.from(tok.refresh, "utf8"));
      let work: Work | null = null;
      if (c.push || c.meetings) {
        work = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("calendar_sync"));
          const r = await tx.$queryRaw<{ j: Work | null }[]>(Prisma.sql`SELECT calendar_sync_work(${c.account_id}::uuid) AS j`);
          return r[0]?.j ?? null;
        });
      }
      const conflicted = new Set<string>(); // external ids edited outside: force the push even when the hash is unchanged
      if (c.pull) {
        const today = new Date().toISOString().slice(0, 10);
        const raw = await prov.list(tok.access, today, addDays(today, c.pull_days));
        pulled = true;
        const byExternal = new Map((work?.links ?? []).map((l) => [l.external_id, l]));
        const taskTitle = new Map((work?.tasks ?? []).map((t) => [t.task_id, t]));
        const meetingById = new Map((work?.meetings ?? []).map((m) => [m.meeting_id, m]));
        const inviteCopy = new Set((work?.meetings ?? []).map((m) => `${m.title}|${m.starts_at}`));
        for (const e of raw) {
          const link = byExternal.get(e.id);
          if (link) {
            const want = link.entity_type === "meeting" ? meetingById.get(link.entity_id) : taskTitle.get(link.entity_id);
            if (want && (e.title !== want.title || (link.entity_type === "meeting" && e.starts_at !== (want as WorkMeeting).starts_at))) conflicted.add(e.id);
            continue; // our own copy is never shown as an outside event (dedup)
          }
          if (e.starts_at && e.attendees > 0 && inviteCopy.has(`${e.title}|${e.starts_at}`)) continue; // the invite copy of a workspace meeting
          events.push(e);
        }
      }
      if (work && (c.push || c.meetings)) {
        calendar = await prov.ensureCalendar(tok.access, c.calendar_ext_id);
        const fresh = c.calendar_ext_id !== null && calendar !== c.calendar_ext_id; // the app calendar was made again: every event is new
        const byEntity = new Map(work.links.map((l) => [`${l.entity_type}:${l.entity_id}`, l]));
        const live = new Set<string>();
        let n = 0;
        if (c.push) {
          for (const t of work.tasks) {
            live.add(`task:${t.task_id}`);
            const l = fresh ? undefined : byEntity.get(`task:${t.task_id}`);
            if (l && l.hash === t.hash && !conflicted.has(l.external_id)) continue;
            if (n++ >= MAX_PUSH) break;
            const id = await prov.upsert(tok.access, calendar, l?.external_id ?? null, { title: t.title, date: t.date });
            pushed.push({ entity_type: "task", entity_id: t.task_id, external_id: id, hash: t.hash });
          }
        }
        if (c.meetings) {
          for (const m of work.meetings) {
            live.add(`meeting:${m.meeting_id}`);
            const l = fresh ? undefined : byEntity.get(`meeting:${m.meeting_id}`);
            if (l && l.hash === m.hash && !conflicted.has(l.external_id)) continue;
            if (n++ >= MAX_PUSH) break;
            const id = await prov.upsert(tok.access, calendar, l?.external_id ?? null, {
              title: m.title, date: m.starts_at.slice(0, 10), starts_at: m.starts_at, ends_at: m.ends_at,
              description: m.description, location: m.location,
              attendees: m.organizer && c.invitees ? m.attendees : [],
              reminder_minutes: c.reminder_minutes < 0 ? null : c.reminder_minutes,
              send_invites: m.organizer && c.invitees,
            });
            pushed.push({ entity_type: "meeting", entity_id: m.meeting_id, external_id: id, hash: m.hash });
          }
        }
        let m2 = 0;
        for (const l of work.links) {
          if (live.has(`${l.entity_type}:${l.entity_id}`)) continue;
          if (m2++ >= MAX_REMOVE) break;
          if (!fresh) await prov.remove(tok.access, calendar, l.external_id);
          removed.push({ entity_type: l.entity_type, entity_id: l.entity_id });
        }
      }
    } catch (e) {
      if (e instanceof ProviderError) {
        error = e.code === "auth" ? "auth" : `request_${e.http ?? 0}`;
        if (e.code === "auth") status = "needs_reconnect";
      } else {
        error = "internal";
      }
      this.log.warn(`calendar sync failed for an account: ${error}`);
    }
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("calendar_sync"));
        await tx.$queryRaw(Prisma.sql`
          SELECT calendar_sync_apply(${c.account_id}::uuid, ${calendar}::text, ${JSON.stringify(pushed)}::jsonb, ${JSON.stringify(removed)}::jsonb,
            ${JSON.stringify(events.map((x) => ({ external_id: x.id, title: x.title, starts_on: x.starts_on, ends_on: x.ends_on, starts_at: x.starts_at, ends_at: x.ends_at, location: x.location, organizer: x.organizer, attendees: x.attendees })))}::jsonb,
            ${pulled}::boolean, ${status}::text, ${error}::text, ${refreshEnc}::text)`);
      });
    } catch (e) {
      this.log.warn(`calendar sync apply failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return error ?? "apply";
    }
    return error;
  }
}
