import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { applyContext, jobContext } from '../common/context';
import { Prisma } from '../generated/prisma/client';
import webpush from 'web-push';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig, type WebPushConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { RegistersService } from '../registers/registers.service';
import { getTransport, runtimeTransport, saveTransport, vapidFromTransport } from '../db/transport-settings';

const PUSH_EVERY_MS = 30_000;
const PUSH_BATCH = 50;
/** The whole message a browser receives. Nothing about a site, task or record: the inbox shows the detail after sign-in, with its own filters. */
export const PUSH_PAYLOAD = JSON.stringify({ type: 'notification', url: '/inbox' });

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2048).refine((u) => u.startsWith('https://'), 'must be https'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }).strict(),
  user_agent: z.string().max(300).optional(),
}).strict();
const endpointSchema = z.object({ endpoint: z.string().url().max(2048) }).strict();

interface Due { sub_id: string; endpoint: string; p256dh: string; auth: string; newest: string; n: number }
export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<{ statusCode: number }>;

/**
 * Web Push for field engineers (item 13, contract 0.15.156). Off until the admin enters
 * the complete VAPID settings in Settings and switches the channel on (migration 12225,
 * gate lifted by TEST2-20261218-28 / P01 in 9982; the private key stays sealed and is
 * unsealed in-server only at send time), or VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and
 * VAPID_SUBJECT are set in the environment as the fallback. A person manages only their
 * own browsers (definer doors, own rows). The sender job runs when JOBS_ENABLED is on
 * and push is configured either way: it finds browsers with new unread in-app
 * notifications and sends the fixed payload above. The bell and the e-mail are not touched.
 */
@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Push');
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  /** The VAPID config in force: stored settings when on, else the environment. Refreshed before each pass. */
  private effective: WebPushConfig;
  /** Replaced in tests. */
  send: PushSend;

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly registers: RegistersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.effective = config.webPush;
    this.send = (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', vapidDetails: { subject: this.effective.subject, publicKey: this.effective.publicKey, privateKey: this.effective.privateKey } });
  }

  get enabled(): boolean { return this.effective.enabled; }

  /** Re-read the stored VAPID row (activation in Settings needs no restart); environment is the fallback. */
  async refreshTransport(): Promise<WebPushConfig> {
    this.effective = vapidFromTransport(await runtimeTransport(this.db, this.config, 'vapid')) ?? this.config.webPush;
    return this.effective;
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => { void gated(this.db, 'web_push', () => this.sendDue()).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)); }, PUSH_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What the browser needs to subscribe. The public key is public by design; the private key never leaves the server. */
  config_(): { enabled: boolean; public_key: string | null } {
    return { enabled: this.enabled, public_key: this.enabled ? this.effective.publicKey : null };
  }

  async myStatus(auth: AuthContext, endpoint: string | undefined): Promise<Record<string, unknown>> {
    await this.refreshTransport();
    const r = await this.registers.call<{ count: number; this_browser: boolean }>(auth, Prisma.sql`SELECT push_my_status(${endpoint ?? null}::text) AS r`);
    return { ...this.config_(), ...r };
  }

  async subscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    await this.refreshTransport();
    if (!this.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is not configured: enter the complete VAPID settings in Settings and switch the channel on, or set the VAPID keys in the server environment.' });
    const b = parse(subscribeSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_subscribe(${b.endpoint}::text, ${b.keys.p256dh}::text, ${b.keys.auth}::text, ${b.user_agent ?? null}::text) AS r`);
  }

  async unsubscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(endpointSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_unsubscribe(${b.endpoint}::text) AS r`);
  }

  /** The sealed VAPID store (migration 12225, gate lifted 9982): entered and switched on in Settings, read at send time. */
  transport() { return getTransport(this.db, 'vapid'); }
  saveTransport(raw: unknown) { return saveTransport(this.db, this.config, 'vapid', raw); }

  /** Point 23: the admin subscription list, masked in the door (host only, never endpoint or keys). */
  async adminSubscriptions(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.refreshTransport();
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_subscriptions_json() AS r`);
    return { enabled: this.enabled, ...r };
  }

  /**
   * Point 23: subscription management actions from Settings. `test` sends the
   * fixed test payload to the admin's own browsers, or to one chosen
   * subscription; `remove` deletes one subscription with a reason (audited
   * in the door). Targets come from the server-only door and are never
   * returned over HTTP.
   */
  async adminSubscriptionAction(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({
      action: z.enum(['test', 'remove']),
      id: z.string().uuid().optional(),
      reason: z.string().trim().min(3).max(500).optional(),
    }).strict(), raw);
    if (b.action === 'remove') {
      if (!b.id || !b.reason) throw problems.validation([{ path: '/id', code: 'invalid', message: 'Removing a subscription needs its id and a reason.' }]);
      return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_subscription_remove(${b.id}::uuid, ${b.reason}::text) AS r`);
    }
    await this.refreshTransport();
    if (!this.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is not configured: generate or enter the VAPID settings in Settings and switch the channel on first.' });
    const r = await this.registers.call<{ items: { id: string; endpoint: string; p256dh: string; auth: string }[] }>(
      auth, Prisma.sql`SELECT push_test_targets_json(${b.id ?? null}::uuid) AS r`);
    const targets = r.items ?? [];
    if (targets.length === 0) throw new ProblemException(409, 'invalid_transition', { detail: 'No subscription to test: turn device alerts on for this browser first, or choose a subscription.' });
    let sent = 0, failed = 0;
    for (const s of targets) {
      try {
        await this.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, PUSH_PAYLOAD);
        sent++;
      } catch { failed++; }
    }
    return { action: 'test', targets: targets.length, sent, failed };
  }

  async adminStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.refreshTransport();
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_status_json() AS r`);
    return { enabled: this.enabled, ...r };
  }

  /** One pass of the sender. Returns how many browsers were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
    await this.refreshTransport();
    if (!this.enabled || this.busy) return { sent: 0, failed: 0 };
    this.busy = true;
    try {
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
