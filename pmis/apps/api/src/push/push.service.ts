import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { applyContext, jobContext } from '../common/context';
import { Prisma } from '../generated/prisma/client';
import webpush from 'web-push';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { RegistersService } from '../registers/registers.service';
import { getTransport, runtimeTransport, saveTransport, vapidFromTransport } from '../db/transport-settings';
import { SelfHealingService } from '../integrations/self-healing/self-healing.service';
import { getTransport, loadTransportRuntime, saveTransport, vapidFromTransport } from '../db/transport-settings';

const PUSH_EVERY_MS = 30_000;
const PUSH_BATCH = 50;
/** The whole message a browser receives. Nothing about a site, task or record: the inbox shows the detail after sign-in, with its own filters. */
export const PUSH_PAYLOAD = JSON.stringify({ type: 'notification', url: '/inbox' });

/** A browser push endpoint is a public push service: https only, no URL credentials, and never a
 *  loopback/private/link-local/metadata literal or a local/internal name (SSRF guard; the fixed
 *  payload carries no record data). DNS names still resolve in the web-push client. */
function pushEndpointAllowed(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  const v4 = host.split('.').map(Number);
  if (v4.length === 4 && v4.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) {
    return !(v4[0] === 10 || v4[0] === 127 || v4[0] === 0
      || (v4[0] === 172 && v4[1]! >= 16 && v4[1]! <= 31)
      || (v4[0] === 192 && v4[1] === 168) || (v4[0] === 169 && v4[1] === 254)
      || (v4[0] === 100 && v4[1]! >= 64 && v4[1]! <= 127) || v4[0]! >= 224);
  }
  if (host.includes(':')) {
    return !(host === '::1' || host === '::' || host.startsWith('fe8') || host.startsWith('fe9')
      || host.startsWith('fea') || host.startsWith('feb') || host.startsWith('fc') || host.startsWith('fd')
      || host.startsWith('ff') || host.startsWith('::ffff:'));
  }
  return true;
}

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048).refine(pushEndpointAllowed, 'must be a public https push endpoint'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }).strict(),
  user_agent: z.string().max(300).optional(),
}).strict();
const endpointSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();

interface Due { sub_id: string; endpoint: string; p256dh: string; auth: string; newest: string; n: number }
export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<{ statusCode: number }>;

/**
 * Web Push for field engineers (item 13, contract 0.15.156). The admin enters the VAPID public/private keys and subject in
 * Settings, switches them on and saves (migrations 12225/12412): web push then works at once, with no server environment
 * file and no restart; while the Settings switch is off it stays off (fail-closed, no environment fallback). A person manages only
 * their own browsers (definer doors, own rows). The sender timer runs when JOBS_ENABLED is on and checks the active
 * settings every cycle, so switching push on in Settings needs no restart. The bell and the e-mail are not touched.
 */
@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Push');
  private busy = false;
  private sendCustom: PushSend | null = null;
  /** Replaced in tests; the default sender signs with the active VAPID settings of each pass. */
  get send(): PushSend {
    return this.sendCustom ?? ((sub, payload) => this.sendDefault(sub, payload));
  }
  set send(fn: PushSend) {
    this.sendCustom = fn;
  }
  private vapidNow: { subject: string; publicKey: string; privateKey: string } | null = null;
  private lastEnabled = false;
  private sendDefault(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string): Promise<{ statusCode: number }> {
    const v = this.vapidNow;
    if (!v) return Promise.reject(new Error('Web Push is not switched on in Settings.'));
    if (!pushEndpointAllowed(sub.endpoint)) return Promise.reject(new Error('Web Push endpoint is not a public https push service.'));
    return webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', vapidDetails: { subject: v.subject, publicKey: v.publicKey, privateKey: v.privateKey } });
  }

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly registers: RegistersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly selfHealing?: SelfHealingService,
  ) {
    this.effective = config.webPush;
    this.send = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', vapidDetails: { subject: this.effective.subject, publicKey: this.effective.publicKey, privateKey: this.effective.privateKey } });
  }

  get enabled(): boolean { return this.effective.enabled; }

  /** Re-read the stored VAPID row (activation in Settings needs no restart); environment is the fallback. */
  async refreshTransport(): Promise<WebPushConfig> {
    this.effective = vapidFromTransport(await runtimeTransport(this.db, this.config, 'vapid')) ?? this.config.webPush;
    return this.effective;
  ) {}

  /** Last effective Settings switch read by effectiveVapid(); false until the first read (fail closed).
   *  Decisions that must be current call effectiveVapid() itself, never this snapshot. */
  get enabled(): boolean { return this.lastEnabled; }

  /**
   * The VAPID keys push actually uses (migration 12412): only the keys the admin entered and switched on
   * in Settings. Off, incomplete, cleared or unreadable settings fail closed — never an environment fallback.
   */
  async effectiveVapid(): Promise<{ enabled: boolean; publicKey: string; privateKey: string; subject: string }> {
    const v = vapidFromTransport(await loadTransportRuntime(this.db, this.config, 'vapid'));
    this.lastEnabled = v !== null;
    return v ?? { enabled: false, publicKey: '', privateKey: '', subject: '' };
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('web_push', PUSH_EVERY_MS, () => gated(this.db, 'web_push', () => this.sendDue()).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)));
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister('web_push');
  }

  /** What the browser needs to subscribe. The public key is public by design; the private key never leaves the server. */
  async config_(): Promise<{ enabled: boolean; public_key: string | null }> {
    const v = await this.effectiveVapid();
    return { enabled: v.enabled, public_key: v.enabled ? v.publicKey : null };
  }

  async myStatus(auth: AuthContext, endpoint: string | undefined): Promise<Record<string, unknown>> {
    const r = await this.registers.call<{ count: number; this_browser: boolean }>(auth, Prisma.sql`SELECT push_my_status(${endpoint ?? null}::text) AS r`);
    return { ...(await this.config_()), ...r };
  }

  async subscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    if (!(await this.effectiveVapid()).enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is not switched on: a System Admin enters the VAPID keys in Settings > Alerts > Web push and switches them on.' });
    const b = parse(subscribeSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_subscribe(${b.endpoint}::text, ${b.keys.p256dh}::text, ${b.keys.auth}::text, ${b.user_agent ?? null}::text) AS r`);
  }

  async unsubscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(endpointSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_unsubscribe(${b.endpoint}::text) AS r`);
  }

  /** The sealed VAPID settings (migrations 12225/12412): entered and switched on in Settings, they activate push at once. */
  transport() { return getTransport(this.db, 'vapid'); }
  saveTransport(raw: unknown) { return saveTransport(this.db, this.config, 'vapid', raw); }

  async adminStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_status_json() AS r`);
    return { enabled: (await this.effectiveVapid()).enabled, ...r };
  }

  /** AUTO-ACT-SMTP-VAPID-JOBS (contract 0.15.9496): the registration status of what Web Push delivery needs, System Admin only. Booleans and the
   *  project/url identities only; the keys themselves are never read out. */
  async providersStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can read the push registration status.' });
    const reg = this.config.pushRegistration ?? {
      firebase: { registered: false, projectId: '', clientEmail: '', privateKey: '' },
      supabase: { registered: false, url: '', anonKey: '' },
    };
    return {
      webpush: { enabled: (await this.effectiveVapid()).enabled },
      firebase: { registered: reg.firebase.registered, project_id: reg.firebase.registered ? reg.firebase.projectId : null },
      supabase: { registered: reg.supabase.registered, url: reg.supabase.registered ? reg.supabase.url : null },
    };
  }

  /**
   * One real test push to the requesting System Admin's own subscribed browsers (activation proof):
   * the same sealed Settings keys and fixed payload as the sender, no cursor movement and no other
   * person's browser. Off/cleared settings or no own browser sends nothing and says so.
   */
  async testSend(auth: AuthContext): Promise<{ ok: boolean; browsers: number; sent: number; failed: number; detail: string }> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can send a web-push test.' });
    const vapid = await this.effectiveVapid();
    if (!vapid.enabled) return { ok: false, browsers: 0, sent: 0, failed: 0, detail: 'Web Push is switched off or no VAPID key is entered yet. Enter the keys in Settings and switch them on first.' };
    const r = await this.registers.call<{ items: { endpoint: string; p256dh: string; auth: string }[] }>(auth, Prisma.sql`SELECT push_my_subscriptions_for_test() AS r`);
    const mine = r.items ?? [];
    if (mine.length === 0) return { ok: false, browsers: 0, sent: 0, failed: 0, detail: 'No subscribed browser of yours yet. Turn on notifications on your device first.' };
    let sent = 0; let failed = 0;
    this.vapidNow = vapid;
    try {
      for (const sub of mine) {
        try { await this.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, PUSH_PAYLOAD); sent++; }
        catch { failed++; }
      }
    } finally { this.vapidNow = null; }
    return { ok: failed === 0, browsers: mine.length, sent, failed,
      detail: failed === 0 ? 'Test push sent to your browser.' : 'The push service refused the test push for a browser.' };
  }

  /** Generate a fresh VAPID pair on the server, seal the private key in the
   * transport store and switch Web Push on (item 23): first activation needs
   * no key hunt — generate, then browsers subscribe with the public key. */
  async generateVapid(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can generate VAPID keys.' });
    const b = parse(z.object({
      subject: z.string().trim().regex(/^(mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/).max(320),
      sender_name: z.string().trim().max(200).optional(),
      reason: z.string().trim().min(3).max(500),
      version: z.number().int().min(0).optional(),
    }).strict(), raw);
    const keys = webpush.generateVAPIDKeys();
    const saved = await saveTransport(this.db, this.config, 'vapid', {
      enabled: true, reason: b.reason, version: b.version, secret: keys.privateKey,
      config: { public_key: keys.publicKey, subject: b.subject },
    });
    await this.refreshTransport();
    return { enabled: this.enabled, public_key: keys.publicKey, subject: b.subject,
      sender_name: b.sender_name ?? null, version: saved.version };
  }

  /** Send a test push to the admin's own subscribed browsers now. */
  async testPush(auth: AuthContext): Promise<Record<string, unknown>> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can send a test push.' });
    await this.refreshTransport();
    if (!this.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is not configured: generate or enter the VAPID settings in Settings and switch the channel on.' });
    const subs = await this.registers.call<Array<{ id: string; endpoint: string; p256dh: string; auth: string }>>(
      auth, Prisma.sql`SELECT push_my_subscriptions() AS r`);
    if (!subs.length) throw problems.validation(
      [{ path: '/subscriptions', code: 'empty', message: 'This admin has no subscribed browser yet; turn notifications on in this browser first.' }],
      'No subscribed browser for the test push.');
    let sent = 0; let failed = 0;
    for (const sub of subs) {
      try {
        await this.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ type: 'test', url: '/inbox' }));
        sent += 1;
      } catch { failed += 1; }
    }
    return { sent, failed, browsers: subs.length };
  }

  /** Every subscription (System Admin): masked endpoint host, owner, health. */
  async adminSubscriptions(auth: AuthContext, limit = 200): Promise<Record<string, unknown>> {
    const items = await this.registers.call<unknown[]>(auth,
      Prisma.sql`SELECT push_admin_subscriptions_json(${limit}::integer) AS r`);
    return { items, total: items.length };
  }

  async adminDeleteSubscription(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation(
      [{ path: '/id', code: 'invalid', message: 'A subscription id.' }], 'Invalid subscription id.');
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_admin_delete_subscription(${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** One pass of the sender. Returns how many browsers were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
    if (this.busy) return { sent: 0, failed: 0 };
    const vapid = await this.effectiveVapid();
    if (!vapid.enabled) return { sent: 0, failed: 0 };
    this.busy = true;
    this.vapidNow = vapid;
    try {
      // Connect admin policies (99979): push_notifications off, or inside the
      // admin quiet hours, means no browser push this pass (in-app inbox and
      // e-mail are untouched). Read live from the database: no restart.
      const policyRows = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('web_push'));
        return tx.$queryRaw<{ r: { push_notifications?: boolean; push_quiet_start?: string | null; push_quiet_end?: string | null } }[]>(
          Prisma.sql`SELECT connect_policies() AS r`);
      }).catch(() => []);
      const policy = policyRows[0]?.r;
      if (policy && policy.push_notifications === false) return { sent: 0, failed: 0 };
      const quiet = (v: string | null | undefined): number | null => {
        const m = typeof v === 'string' ? /^(\d{2}):(\d{2})$/.exec(v) : null;
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
      };
      const qStart = quiet(policy?.push_quiet_start); const qEnd = quiet(policy?.push_quiet_end);
      if (qStart !== null && qEnd !== null && qStart !== qEnd) {
        const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
        const inQuiet = qStart < qEnd ? (nowMin >= qStart && nowMin < qEnd) : (nowMin >= qStart || nowMin < qEnd);
        if (inQuiet) return { sent: 0, failed: 0 };
      }
      // 9998: push_due checks the signed web_push job context, like push_mark below
      const rows = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('web_push'));
        return tx.$queryRaw<Due[]>(Prisma.sql`SELECT sub_id, endpoint, p256dh, auth, newest::text AS newest, n FROM push_due(${PUSH_BATCH}::int)`);
      });
      if (rows.length === 0) return { sent: 0, failed: 0 };
      const id = await this.runs.start('web_push');
      let sent = 0, failed = 0;
      for (const r of rows) {
        let outcome: 'ok' | 'gone' | 'failed' = 'ok';
        // 03: a suppressed endpoint never sends again.
        if (this.selfHealing && await this.selfHealing.isSuppressed('web_push', 'web_push', r.endpoint)) {
          outcome = 'gone';
        } else try {
          await this.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, PUSH_PAYLOAD);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          outcome = code === 404 || code === 410 ? 'gone' : 'failed';
          // 03: a gone subscription feeds the unified suppression list.
          if (outcome === 'gone' && this.selfHealing) {
            await this.selfHealing.recordSendFailure('web_push', 'web_push', r.endpoint,
              'gone', 'web_push', `HTTP ${code}`, r.sub_id);
          }
        }
        // 9470: push_mark checks the signed web_push job context
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('web_push'));
          await tx.$executeRaw(Prisma.sql`SELECT push_mark(${r.sub_id}::uuid, ${r.newest}::timestamptz, ${outcome}::text)`);
        });
        if (outcome === 'ok') sent++; else failed++;
      }
      await this.runs.finish(id, failed > 0 ? 'failed' : 'ok', sent, failed > 0 ? `${failed} push(es) failed` : null, { sent, failed });
      return { sent, failed };
    } finally {
      this.busy = false;
      this.vapidNow = null;
    }
  }
}
