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
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { RegistersService } from '../registers/registers.service';
import { getTransport, saveTransport } from '../db/transport-settings';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { classifyPushOutcome, deviceTokenProblem, pushEndpointProblem, pushProviderFingerprint } from './push-delivery';
import { chunkExpo, expoSendCall, oneSignalProbeCall, oneSignalSendCall, parseExpoTickets, parseOneSignalResult } from './expo-onesignal';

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
const reason = z.string().trim().min(3).max(500);
const deviceSchema = z.object({
  provider: z.enum(['expo', 'onesignal']),
  token: z.string().min(8).max(4096),
  user_agent: z.string().max(300).optional(),
}).strict();
const providerSaveSchema = z.object({
  provider: z.enum(['expo', 'onesignal']),
  enabled: z.boolean(),
  app_id: z.string().trim().max(200).optional(),
  secret: z.string().min(8).max(2000).optional(),
  clear_secret: z.boolean().optional(),
  reason,
}).strict();
const providerTestSchema = z.object({ provider: z.enum(['expo', 'onesignal']), reason }).strict();
const providerDeleteSchema = z.object({ provider: z.enum(['expo', 'onesignal']), reason }).strict();

interface Due { sub_id: string; endpoint: string; p256dh: string; auth: string; newest: string; n: number }
export type PushSend = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<{ statusCode: number }>;

/**
 * Web Push for field engineers (item 13, contract 0.15.156). The admin enters the VAPID public/private keys and subject in
 * Settings — or generates a pair in the browser there, which fills the entry fields — switches them on and saves
 * (migrations 12225/12412): web push then works at once, with no server environment file and no restart; the
 * environment keys remain a fallback while the Settings switch is off. A person manages only their own browsers
 * (definer doors, own rows). The sender job runs only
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
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => { void gated(this.db, 'web_push', async () => { await this.sendDue(); await this.sendDueDevices(); }).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)); }, PUSH_EVERY_MS);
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
    const problem = pushEndpointProblem(b.endpoint);
    if (problem) throw new ProblemException(422, 'validation_failed', { detail: `The push endpoint is refused (${problem}).` });
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_subscribe(${b.endpoint}::text, ${b.keys.p256dh}::text, ${b.keys.auth}::text, ${b.user_agent ?? null}::text) AS r`);
  }

  async unsubscribe(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(endpointSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_unsubscribe(${b.endpoint}::text) AS r`);
  }

  /** The sealed dormant VAPID store (migration 12225): entered in Settings, OFF by default, never activates push. */
  transport() { return getTransport(this.db, 'vapid'); }
  saveTransport(raw: unknown) { return saveTransport(this.db, this.config, 'vapid', raw); }

  async adminStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_status_json() AS r`);
    return { enabled: this.enabled, ...r };
  }


  /** Own Expo/OneSignal device token on the one push_subscriptions register (999987). */
  async registerDevice(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(deviceSchema, raw);
    if (b.provider === 'expo' && deviceTokenProblem('expo', b.token)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The Expo push token shape is invalid.' });
    }
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_device_register(${b.provider}::text, ${b.token}::text, ${b.user_agent ?? null}::text) AS r`);
  }

  async unregisterDevice(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(deviceSchema.omit({ user_agent: true }), raw);
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_device_unregister(${b.provider}::text, ${b.token}::text) AS r`);
  }

  /** Admin masked Expo/OneSignal configuration (secrets never returned). */
  async providerConfig(auth: AuthContext): Promise<Record<string, unknown>> {
    return this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_provider_config_json() AS r`);
  }

  /** Save Expo/OneSignal OFF by default; enabling is gated in DB by a fresh recorded test (999987). */
  async saveProvider(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(providerSaveSchema, raw);
    const payload: Record<string, unknown> = {
      provider: b.provider, enabled: b.enabled, app_id: b.app_id ?? '',
    };
    if (b.secret) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
      payload.secret_enc = encryptSecret(key, `push-provider:${b.provider}`, Buffer.from(b.secret, 'utf8'));
    } else if (b.clear_secret) payload.secret_enc = null;
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  private async providerForTest(auth: AuthContext, provider: string):
    Promise<{ enabled: boolean; app_id: string; secret: string | null }> {
    const cfg = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_for_test(${provider}::text) AS r`);
    let secret: string | null = null;
    if (typeof cfg?.secret_enc === 'string' && cfg.secret_enc) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
      secret = decryptSecret(key, `push-provider:${provider}`, cfg.secret_enc).toString('utf8');
    }
    return { enabled: cfg?.enabled === true, app_id: String(cfg?.app_id ?? ''), secret };
  }

  /**
   * Test Connection for the exact saved Expo/OneSignal configuration.
   * OneSignal probes the app with the sealed key; Expo has no identity door,
   * so the test validates the sealed access-token shape against exp.host
   * receipts door with an empty id list and records only a real 2xx.
   */
  async testProvider(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(providerTestSchema, raw);
    const cfg = await this.providerForTest(auth, b.provider);
    const fingerprint = pushProviderFingerprint(b.provider, cfg.app_id, Boolean(cfg.secret));
    let ok = false;
    let detail = 'Save the provider configuration off first.';
    try {
      if (b.provider === 'onesignal') {
        if (!cfg.app_id || !cfg.secret) detail = 'OneSignal app id and sealed REST key are required.';
        else {
          const call = oneSignalProbeCall({ appId: cfg.app_id, restApiKey: cfg.secret });
          const res = await fetch(call.url, { headers: call.headers, signal: AbortSignal.timeout(15_000), redirect: 'error' });
          ok = res.ok;
          detail = ok ? 'OneSignal accepted the sealed key.' : `OneSignal answered ${res.status}.`;
        }
      } else if (!cfg.secret) {
        detail = 'Expo access token is required.';
      } else {
        const res = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.secret}` },
          body: JSON.stringify({ ids: [] }),
        });
        ok = res.ok;
        detail = ok ? 'Expo accepted the sealed access token.' : `Expo answered ${res.status}.`;
      }
    } catch (e) {
      detail = e instanceof Error ? e.message.slice(0, 200) : 'The provider could not be reached.';
    }
    const recorded = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_record_test(${b.provider}::text, ${fingerprint}::text, ${ok}::boolean, ${b.reason}::text) AS r`);
    return { ok, provider: b.provider, fingerprint, detail, recorded };
  }

  /** Complete delete: provider config, sealed secret, recorded test and its subscriptions (999987). */
  async deleteProvider(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(providerDeleteSchema, raw);
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_delete(${b.provider}::text, ${b.reason}::text) AS r`);
  }

  /**
   * One Expo/OneSignal sender pass over due devices in push_subscriptions.
   * Fixed official hosts only, chunked Expo sends, outcomes classified and
   * applied back to the register (prune gone tokens, count failures).
   */
  async sendDueDevices(): Promise<{ sent: number; failed: number }> {
    const cfg = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('web_push'));
      const rows = await tx.$queryRaw<{ r: Record<string, { enabled?: boolean; app_id?: string; secret_enc?: string }> }[]>(
        Prisma.sql`SELECT push_provider_config_for_sender() AS r`);
      return rows[0]?.r ?? {};
    });
    const key = parseEncKey(this.config.totpEncKey);
    const secretOf = (provider: string): string | null => {
      const enc = cfg[provider]?.secret_enc;
      if (!enc || !key) return null;
      try { return decryptSecret(key, `push-provider:${provider}`, enc).toString('utf8'); } catch { return null; }
    };
    const expoSecret = secretOf('expo');
    const oneSecret = secretOf('onesignal');
    const expoOn = cfg.expo?.enabled === true && Boolean(expoSecret);
    const oneOn = cfg.onesignal?.enabled === true && Boolean(oneSecret) && Boolean(cfg.onesignal?.app_id);
    if (!expoOn && !oneOn) return { sent: 0, failed: 0 };
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('web_push'));
      return tx.$queryRaw<{ sub_id: string; provider: string; device_token: string; newest: string; n: number }[]>(
        Prisma.sql`SELECT sub_id, provider, device_token, newest::text AS newest, n FROM push_device_due(${PUSH_BATCH}::int)`);
    });
    let sent = 0; let failed = 0;
    const mark = async (id: string, newest: string, outcome: 'ok' | 'gone' | 'failed') => {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('web_push'));
        await tx.$executeRaw(Prisma.sql`SELECT push_device_mark(${id}::uuid, ${newest}::timestamptz, ${outcome}::text)`);
      });
      if (outcome === 'ok') sent++; else failed++;
    };
    const msg = { title: 'Notification', body: 'You have something new.', data: { type: 'notification', url: '/inbox' } };
    if (expoOn) {
      const due = rows.filter((r) => r.provider === 'expo');
      for (const chunk of chunkExpo(due.map((r) => ({ token: r.device_token, ...msg })))) {
        const part = due.splice(0, chunk.length);
        try {
          const call = expoSendCall(chunk);
          const res = await fetch(call.url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
            headers: { ...call.headers, authorization: `Bearer ${expoSecret}` }, body: call.body,
          });
          const tickets = parseExpoTickets(await res.json().catch(() => null));
          for (let i = 0; i < part.length; i++) {
            const t = tickets[i];
            const cls = t?.ok ? classifyPushOutcome(200)
              : classifyPushOutcome(res.status, null, t?.errorCode ?? null);
            await mark(part[i]!.sub_id, part[i]!.newest,
              cls.kind === 'delivered' ? 'ok' : cls.kind === 'prune_token' ? 'gone' : 'failed');
          }
        } catch {
          for (const r of part) await mark(r.sub_id, r.newest, 'failed');
        }
      }
    }
    if (oneOn) {
      for (const r of rows.filter((x) => x.provider === 'onesignal')) {
        try {
          const call = oneSignalSendCall(
            { appId: String(cfg.onesignal?.app_id), restApiKey: oneSecret as string },
            [{ token: r.device_token, ...msg }]);
          const res = await fetch(call.url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
            headers: call.headers, body: call.body,
          });
          const out = parseOneSignalResult(await res.json().catch(() => null));
          const cls = classifyPushOutcome(out.ok ? 200 : res.status, res.headers.get('retry-after'));
          await mark(r.sub_id, r.newest,
            cls.kind === 'delivered' ? 'ok' : cls.kind === 'prune_token' ? 'gone' : 'failed');
        } catch {
          await mark(r.sub_id, r.newest, 'failed');
        }
      }
    }
    return { sent, failed };
  }

  /** One pass of the sender. Returns how many browsers were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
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
        if (pushEndpointProblem(r.endpoint)) {
          outcome = 'gone';
        } else try {
          await this.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, PUSH_PAYLOAD);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode ?? 0;
          const headers = (e as { headers?: Record<string, string> }).headers;
          const cls = classifyPushOutcome(code, headers?.['retry-after'] ?? null);
          outcome = cls.kind === 'prune_token' ? 'gone' : 'failed';
          if (cls.kind === 'retry') this.log.warn(`web push retryable ${cls.status} retry_after=${cls.retryAfterSeconds ?? ''}`);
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
