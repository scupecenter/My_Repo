import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { applyContext, jobContext } from '../common/context';
import { Prisma } from '../generated/prisma/client';
import webpush from 'web-push';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../logs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { RegistersService } from '../registers/registers.service';

export const PUSH_EVERY_MS = 30_000;
export const PUSH_BATCH = 50;
/** The whole message a browser receives. Nothing about a site, task or record: the inbox shows the detail after sign-in, with its own filters. */
export const PUSH_PAYLOAD = JSON.stringify({ type: 'notification', url: '/inbox' });
/** C5-15: the My Day push carries the same fixed shape, but opens the My Day page. */
export const PUSH_MY_DAY_PAYLOAD = JSON.stringify({ type: 'notification', url: '/my-work/my-day' });

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048).refine((u) => u.startsWith('https://'), 'must be https'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }).strict(),
  user_agent: z.string().max(300).optional(),
}).strict();
const endpointSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();
/** C5-15: the My Day push switches (one per box, all off by default) and the version for If-Match. */
const myDayPushPrefsSchema = z
  .object({
    boxes: z
      .object({ late: z.boolean().optional(), due_today: z.boolean().optional(), awaiting_my_approval: z.boolean().optional(), mentions: z.boolean().optional() })
      .strict(),
    version: z.number().int().min(0).nullable().optional(),
  })
  .strict();

interface Due { sub_id: string; endpoint: string; p256dh: string; auth: string; newest: string; n: number }
export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<{ statusCode: number }>;

/**
 * Web Push for field engineers (item 13, contract 0.15.156). Off until VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are set in the environment;
 * the keys are never created or stored by the app. A person manages only their own browsers (definer doors, own rows). The sender job runs only
 * when JOBS_ENABLED is on and push is configured: it finds browsers with new unread in-app notifications and sends the fixed payload above. The bell and
 * the e-mail are not touched.
 */
@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Push');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  /** Replaced in tests. */
  send: PushSend;

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly registers: RegistersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.send = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', vapidDetails: { subject: config.webPush.subject, publicKey: config.webPush.publicKey, privateKey: config.webPush.privateKey } });
  }

  get enabled(): boolean { return this.config.webPush.enabled; }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled || !this.enabled) return;
    // C5-15: the My Day pass runs first, so a browser pushed for My Day is not pushed again for the inbox in the same tick.
    this.timer = setInterval(() => { void gated(this.db, 'web_push', async () => { await this.sendMyDayDue(); await this.sendDue(); }).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)); }, PUSH_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What the browser needs to subscribe. The public key is public by design; the private key never leaves the server. */
  config_(): { enabled: boolean; public_key: string | null } {
    return { enabled: this.enabled, public_key: this.enabled ? this.config.webPush.publicKey : null };
  }

  async myStatus(auth: AuthContext, endpoint: string | undefined): Promise<Record<string, unknown>> {
    const r = await this.registers.call<{ count: number; this_browser: boolean }>(auth, Prisma.sql`SELECT push_my_status(${endpoint ?? null}::text) AS r`);
    return { ...this.config_(), ...r };
  }

  async subscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    if (!this.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is not configured on this server.' });
    const b = parse(subscribeSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_subscribe(${b.endpoint}::text, ${b.keys.p256dh}::text, ${b.keys.auth}::text, ${b.user_agent ?? null}::text) AS r`);
  }

  async unsubscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(endpointSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_unsubscribe(${b.endpoint}::text) AS r`);
  }

  /** C5-15: the caller's My Day push switches (all off by default). */
  async myDayPrefs(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT my_day_push_prefs() AS r`);
  }

  /** C5-15: save the caller's My Day push switches. A stale version is refused. */
  async saveMyDayPrefs(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(myDayPushPrefsSchema, raw);
    try {
      return await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT my_day_push_prefs_set(${JSON.stringify(b.boxes)}::jsonb, ${b.version ?? null}::integer) AS r`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/precondition_failed/.test(msg)) throw new ProblemException(412, 'precondition_failed', { detail: 'The settings changed since you read them. Reload and try again.' });
      throw e;
    }
  }

  async adminStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_status_json() AS r`);
    return { enabled: this.enabled, ...r };
  }

  /** C5-15: one pass of the My Day sender. Same cursor and mark as the main sender, so a push never goes out twice; runs before sendDue in the tick. */
  async sendMyDayDue(): Promise<{ sent: number; failed: number }> {
    if (!this.enabled || this.busy) return { sent: 0, failed: 0 };
    this.busy = true;
    try {
      const rows = await this.db.client.$queryRaw<Due[]>(Prisma.sql`SELECT sub_id, endpoint, p256dh, auth, newest::text AS newest, n FROM my_day_push_due(${PUSH_BATCH}::int)`);
      if (rows.length === 0) return { sent: 0, failed: 0 };
      const id = await this.runs.start('web_push');
      let sent = 0, failed = 0;
      for (const r of rows) {
        let outcome: 'ok' | 'gone' | 'failed' = 'ok';
        try {
          await this.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, PUSH_MY_DAY_PAYLOAD);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          outcome = code === 404 || code === 410 ? 'gone' : 'failed';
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
    }
  }

  /** One pass of the sender. Returns how many browsers were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
    if (!this.enabled || this.busy) return { sent: 0, failed: 0 };
    this.busy = true;
    try {
      const rows = await this.db.client.$queryRaw<Due[]>(Prisma.sql`SELECT sub_id, endpoint, p256dh, auth, newest::text AS newest, n FROM push_due(${PUSH_BATCH}::int)`);
      if (rows.length === 0) return { sent: 0, failed: 0 };
      const id = await this.runs.start('web_push');
      let sent = 0, failed = 0;
      for (const r of rows) {
        let outcome: 'ok' | 'gone' | 'failed' = 'ok';
        try {
          await this.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, PUSH_PAYLOAD);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          outcome = code === 404 || code === 410 ? 'gone' : 'failed';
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
    }
  }
}
