import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { createECDH } from 'node:crypto';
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
import { pinnedLookup, resolveWebhookUrl, requestPinnedHttpsBody } from '../integrations/pinned-https';
import { Agent as HttpsAgent } from 'node:https';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { SelfHealingService } from '../integrations/self-healing/self-healing.service';
import { applyFieldMapping, classifyPushOutcome, dedupeByToken, deviceTokenProblem, pushActivationVerdict, pushConfigFingerprint, pushEndpointProblem, pushPinnedHostProblem, pushProviderFingerprint, vapidSubjectProblem, PUSH_PROVIDER_CATALOG, pushReportRows, pushMobileStatus } from './push-delivery';
import { chunkExpo, expoReceiptCall, expoSendCall, oneSignalProbeCall, oneSignalSendCall, oneSignalSubscriptionsCall, parseExpoReceipts, parseExpoTickets, parseOneSignalResult, parseOneSignalSubscriptions } from './expo-onesignal';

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
  field_mapping: z.record(z.string().max(64), z.string().max(64)).optional(),
  conflict_policy: z.enum(['newest_wins', 'keep_first', 'reject']).optional(),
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
 * There is no environment fallback. A person manages only their own browsers
 * (definer doors, own rows). The sender job runs only
 * when JOBS_ENABLED is on and push is configured: it finds browsers with new unread in-app notifications and sends the fixed payload above. The bell and
 * the e-mail are not touched.
 */
@Injectable()
export class PushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Push');
  private busy = false;
  /** VAPID in force: sealed Settings row only, never the environment (package 8). */
  private effective: WebPushConfig = { enabled: false, publicKey: '', privateKey: '', subject: '' };
  /** Replaced in tests. */
  send: PushSend;

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    private readonly registers: RegistersService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly selfHealing?: SelfHealingService,
  ) {
    this.send = async (sub, payload) => {
      // Pin the connection to the addresses validated for this endpoint
      // (DNS-rebinding/SSRF, point 7); TLS SNI/cert stay on the hostname.
      const resolved = await resolveWebhookUrl(sub.endpoint);
      if ('error' in resolved) throw Object.assign(new Error(`push endpoint refused: ${resolved.error}`), { statusCode: 410 });
      const agent = new HttpsAgent({ lookup: pinnedLookup(resolved.target.addresses) as never });
      try {
        return await webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'normal', agent,
          vapidDetails: { subject: this.effective.subject, publicKey: this.effective.publicKey, privateKey: this.effective.privateKey } });
      } finally { agent.destroy(); }
    };
  }

  get enabled(): boolean { return this.effective.enabled; }

  /** Re-read the sealed VAPID Settings row; OFF when absent/incomplete. No env fallback. */
  async refreshTransport() {
    this.effective = vapidFromTransport(await runtimeTransport(this.db, this.config, 'vapid'))
      ?? { enabled: false, publicKey: '', privateKey: '', subject: '' };
    return this.effective;
  }

  /** Pinned HTTPS to a fixed official provider host only (SSRF/rebinding, point 7). */
  private async pinnedCall(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
    const provider = new URL(url).hostname === 'exp.host' ? 'expo' : 'onesignal';
    const problem = pushPinnedHostProblem(provider, url);
    if (problem) throw new Error(`push host not allowed (${problem})`);
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`push host refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method, headers: init.headers, body: init.body,
      timeoutMs: 15_000, maxResponseBytes: 1_048_576,
    });
    let json: unknown = null;
    try { json = JSON.parse(res.body.toString('utf8')); } catch { json = null; }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: res.headers, json };
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('web_push', PUSH_EVERY_MS, () => gated(this.db, 'web_push', () => this.sendDue()).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)));
    this.timer = setInterval(() => { void gated(this.db, 'web_push', async () => { await this.sendDue(); await this.sendDueDevices(); await this.syncExpoReceipts(); await this.syncOneSignalSubscriptions(); }).catch((e: unknown) => this.log.warn(`web push failed: ${e instanceof Error ? e.message : 'error'}`)); }, PUSH_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister('web_push');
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
    if (!this.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Web Push is off: enter the VAPID settings in Settings, test, then switch on.' });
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

  /** VAPID fingerprint: public key + subject + SHA-256 of the private key (never the key itself). */
  private vapidFingerprint(publicKey: string, subject: string, privateKey: string): string {
    return pushConfigFingerprint({ provider: 'web', public_key: publicKey, subject, private_key: privateKey });
  }

  /**
   * Test Connection for the exact saved VAPID configuration (point 4): the sealed
   * private key must derive the saved public key and the subject must be a valid
   * mailto:/https: contact. The result is recorded against the fingerprint; enabling
   * is refused until a fresh successful test matches the exact configuration.
   */
  async testVapid(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can test VAPID settings.' });
    const b = parse(z.object({ reason }).strict(), raw);
    const cfg = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_vapid_for_test() AS r`);
    const config = (cfg?.config ?? {}) as Record<string, unknown>;
    const publicKey = String(config.public_key ?? ''); const subject = String(config.subject ?? '');
    let privateKey = '';
    if (typeof cfg?.secret_enc === 'string' && cfg.secret_enc) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
      try { privateKey = decryptSecret(key, 'notification-transport:vapid', cfg.secret_enc).toString('utf8'); } catch { privateKey = ''; }
    }
    let ok = false; let detail = 'Save the VAPID public key, private key and subject off first.';
    if (publicKey && subject && privateKey) {
      try {
        const ecdh = createECDH('prime256v1');
        ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'));
        const derived = ecdh.getPublicKey(null, 'uncompressed').toString('base64url');
        ok = derived === publicKey && vapidSubjectProblem(subject) === null;
        detail = ok ? 'The sealed private key matches the public key and the subject is valid.'
          : 'The sealed private key does not match the public key, or the subject is invalid.';
      } catch { detail = 'The sealed VAPID private key cannot be read. Re-enter it.'; }
    }
    const fingerprint = this.vapidFingerprint(publicKey, subject, privateKey);
    const recorded = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_vapid_record_test(${fingerprint}::text, ${ok}::boolean, ${b.reason}::text) AS r`);
    return { ok, fingerprint, detail, recorded };
  }

  /** Save VAPID settings; enabling requires a fresh recorded test of this exact fingerprint. */
  async saveTransport(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const body = (raw ?? {}) as Record<string, unknown>;
    const subjectIn = String(((body.config ?? {}) as Record<string, unknown>).subject ?? '');
    if (subjectIn && vapidSubjectProblem(subjectIn)) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The VAPID subject must be a mailto: or https: contact.',
      });
    }
    if (body.enabled === true) {
      const config = (body.config ?? {}) as Record<string, unknown>;
      const publicKey = String(config.public_key ?? ''); const subject = String(config.subject ?? '');
      let privateKey = typeof body.secret === 'string' ? body.secret : '';
      if (!privateKey && body.clear_secret !== true) {
        const cfg = await this.registers.call<Record<string, unknown>>(auth,
          Prisma.sql`SELECT push_vapid_for_test() AS r`);
        if (typeof cfg?.secret_enc === 'string' && cfg.secret_enc) {
          const key = parseEncKey(this.config.totpEncKey);
          if (key) { try { privateKey = decryptSecret(key, 'notification-transport:vapid', cfg.secret_enc).toString('utf8'); } catch { privateKey = ''; } }
        }
      }
      const fingerprint = this.vapidFingerprint(publicKey, subject, privateKey);
      const state = await this.registers.call<Record<string, unknown>>(auth,
        Prisma.sql`SELECT push_vapid_test_state() AS r`);
      const fresh = typeof state?.at === 'string'
        && Date.now() - Date.parse(state.at) < 24 * 3600 * 1000;
      const verdict = pushActivationVerdict({ enabled: true, fingerprint,
        testedFingerprint: fresh && typeof state?.fingerprint === 'string' ? state.fingerprint : null,
        testOk: state?.ok === true });
      if (!privateKey || !verdict.allowed) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'Save the VAPID settings off, run Test Connection on this exact configuration, then enable.',
        });
      }
    }
    return saveTransport(this.db, this.config, 'vapid', raw);
  }

  async adminStatus(auth: AuthContext): Promise<Record<string, unknown>> {
    await this.refreshTransport();
    const r = await this.registers.call<Record<string, unknown>>(auth, Prisma.sql`SELECT push_admin_status_json() AS r`);
    return { enabled: this.enabled, ...r };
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
    await saveTransport(this.db, this.config, 'vapid', {
      enabled: false, reason: b.reason, version: b.version, secret: keys.privateKey,
      config: { public_key: keys.publicKey, subject: b.subject },
    });
    const tested = await this.testVapid(auth, { reason: b.reason });
    if (!tested.ok) throw new ProblemException(422, 'validation_failed', { detail: String(tested.detail) });
    const saved = await this.saveTransport(auth, {
      enabled: true, reason: b.reason,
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
      if (pushEndpointProblem(sub.endpoint)) { failed += 1; continue; }
      try {
        await this.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ type: 'test', url: '/inbox' }));
        sent += 1;
      } catch { failed += 1; }
    }
    return { sent, failed, browsers: subs.length };
  }

  /** Every subscription (System Admin): masked endpoint host, owner, health. */
  async adminSubscriptions(auth: AuthContext, limit = 50, cursor?: string): Promise<Record<string, unknown>> {
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_admin_subscriptions_page(${limit}::integer, ${cursor ?? null}::uuid) AS r`);
  }

  async adminDeleteSubscription(auth: AuthContext, id: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ reason: z.string().trim().min(3).max(500) }).strict(), raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.validation(
      [{ path: '/id', code: 'invalid', message: 'A subscription id.' }], 'Invalid subscription id.');
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_admin_delete_subscription(${id}::uuid, ${b.reason}::text) AS r`);
  }


  /** Complete delete (point 5): VAPID config, sealed private key, recorded
   * test and every web subscription; outbox outcomes stay read-only history. */
  async deleteVapid(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can delete VAPID settings.' });
    const b = parse(z.object({ reason }).strict(), raw);
    const r = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_vapid_delete(${b.reason}::text) AS r`);
    await this.refreshTransport();
    return r;
  }

  /** Delivery outcomes report (points 7/9): secret-free outbox outcomes, cursor page. */
  async deliveryLog(auth: AuthContext, provider: string, limit: number, cursor?: string) {
    if (!['web', 'expo', 'onesignal', 'apns', 'fcm'].includes(provider)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Unknown push provider.' });
    }
    if (cursor && !/^[0-9a-f-]{36}$/i.test(cursor)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Invalid cursor.' });
    }
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_delivery_outcomes_page(${provider}::text, ${Math.max(1, Math.min(limit || 50, 200))}::int, ${cursor ?? null}::uuid) AS r`);
  }

  /** Own Expo/OneSignal device token on the one push_subscriptions register (999987). */
  async registerDevice(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(deviceSchema, raw);
    if (deviceTokenProblem(b.provider, b.token)) {
      throw new ProblemException(422, 'validation_failed', { detail: `The ${b.provider} push token shape is invalid.` });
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
    const mapped = Object.values(b.field_mapping ?? {});
    if (new Set(mapped).size !== mapped.length) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Field mapping targets must be distinct.' });
    }
    const payload: Record<string, unknown> = {
      provider: b.provider, enabled: b.enabled, app_id: b.app_id ?? '',
      field_mapping: b.field_mapping ?? {}, conflict_policy: b.conflict_policy ?? 'newest_wins',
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
    Promise<{ enabled: boolean; app_id: string; secret: string | null; secret_enc: string | null; field_mapping: Record<string, string>; conflict_policy: string }> {
    const cfg = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_for_test(${provider}::text) AS r`);
    let secret: string | null = null;
    if (typeof cfg?.secret_enc === 'string' && cfg.secret_enc) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
      secret = decryptSecret(key, `push-provider:${provider}`, cfg.secret_enc).toString('utf8');
    }
    return { enabled: cfg?.enabled === true, app_id: String(cfg?.app_id ?? ''), secret, secret_enc: typeof cfg?.secret_enc === 'string' ? cfg.secret_enc : null, field_mapping: (cfg?.field_mapping ?? {}) as Record<string, string>, conflict_policy: String(cfg?.conflict_policy ?? 'newest_wins') };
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
    const fingerprint = pushProviderFingerprint(b.provider, cfg.app_id, cfg.secret_enc, cfg.field_mapping, cfg.conflict_policy);
    let ok = false;
    let detail = 'Save the provider configuration off first.';
    try {
      if (b.provider === 'onesignal') {
        if (!cfg.app_id || !cfg.secret) detail = 'OneSignal app id and sealed REST key are required.';
        else {
          const call = oneSignalProbeCall({ appId: cfg.app_id, restApiKey: cfg.secret });
          const res = await this.pinnedCall(call.url, { method: 'GET', headers: call.headers });
          ok = res.ok;
          detail = ok ? 'OneSignal accepted the sealed key.' : `OneSignal answered ${res.status}.`;
        }
      } else if (!cfg.secret) {
        detail = 'Expo access token is required.';
      } else {
        const call = expoReceiptCall([]);
        const res = await this.pinnedCall(call.url, {
          method: 'POST',
          headers: { ...call.headers, authorization: `Bearer ${cfg.secret}` },
          body: call.body,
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

  /** Central catalogue tab 2 + Report Center rows + mobile status (8/23/60). */
  async providerCatalogue(auth: AuthContext) {
    const report = await this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_report_json() AS r`);
    const states = (report?.states ?? {}) as Record<string, { enabled?: boolean; deadLetters?: number }>;
    return { tab: 2, tab_key: 'messaging_notifications',
      tab_label_en: 'Messaging & notifications', tab_label_ar: 'المراسلة والإشعارات',
      packages: PUSH_PROVIDER_CATALOG, report_rows: pushReportRows(states),
      mobile_status: pushMobileStatus(states, 'en'), mobile_status_ar: pushMobileStatus(states, 'ar'),
      report };
  }

  /** Complete delete FCM/APNs (package 23): sealed key, test, config keys,
   * outbox outcome and queue rows for the provider. */
  async deleteMobileProvider(auth: AuthContext, provider: string, raw: unknown): Promise<Record<string, unknown>> {
    if (!['fcm', 'apns'].includes(provider)) throw new ProblemException(422, 'validation_failed', { detail: 'Unknown mobile push provider.' });
    const b = parse(z.object({ reason }).strict(), raw);
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT mobile_push_delete(${provider}::text, ${b.reason}::text) AS r`);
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
      const rows = await tx.$queryRaw<{ r: Record<string, { enabled?: boolean; app_id?: string; secret_enc?: string; field_mapping?: Record<string, string> }> }[]>(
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
    const mark = async (id: string, newest: string, outcome: 'ok' | 'gone' | 'retry' | 'dead', reasonCode: string = outcome, retryAfter: number | null = null) => {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('web_push'));
        await tx.$executeRaw(Prisma.sql`SELECT push_device_mark(${id}::uuid, ${newest}::timestamptz, ${outcome}::text, ${reasonCode}::text, ${retryAfter}::int)`);
      });
      if (outcome === 'ok') sent++; else failed++;
    };
    const base = { title: 'Notification', body: 'You have something new.', data: { type: 'notification', url: '/inbox' } };
    const msgFor = (provider: string) => ({ ...base, data: applyFieldMapping(base.data, cfg[provider]?.field_mapping ?? {}) });
    if (expoOn) {
      const msg = msgFor('expo');
      const due = dedupeByToken(rows.filter((r) => r.provider === 'expo'));
      for (const chunk of chunkExpo(due.map((r) => ({ token: r.device_token, ...msg })))) {
        const part = due.splice(0, chunk.length);
        try {
          const call = expoSendCall(chunk);
          const res = await this.pinnedCall(call.url, {
            method: 'POST',
            headers: { ...call.headers, authorization: `Bearer ${expoSecret}` }, body: call.body,
          });
          const tickets = parseExpoTickets(res.json);
          for (let i = 0; i < part.length; i++) {
            const t = tickets[i];
            const cls = t?.ok ? classifyPushOutcome(200)
              : classifyPushOutcome(res.status, res.headers['retry-after'] ?? null, t?.errorCode ?? null);
            this.log.log(`push expo outcome=${cls.kind} status=${cls.status} reason=${cls.reason}`);
            if (cls.kind === 'delivered' && t?.receiptId) {
              await this.db.client.$transaction(async (tx) => {
                await applyContext(tx, jobContext('web_push'));
                await tx.$executeRaw(Prisma.sql`SELECT push_expo_receipt_store(${part[i]!.sub_id}::uuid, ${t.receiptId}::text)`);
              });
            }
            await mark(part[i]!.sub_id, part[i]!.newest,
              cls.kind === 'delivered' ? 'ok' : cls.kind === 'prune_token' ? 'gone'
                : cls.kind === 'retry' ? 'retry' : 'dead', cls.reason, cls.retryAfterSeconds);
          }
        } catch {
          for (const r of part) await mark(r.sub_id, r.newest, 'retry', 'provider_unreachable');
        }
      }
    }
    if (oneOn) {
      const msg = msgFor('onesignal');
      for (const r of dedupeByToken(rows.filter((x) => x.provider === 'onesignal'))) {
        try {
          const call = oneSignalSendCall(
            { appId: String(cfg.onesignal?.app_id), restApiKey: oneSecret as string },
            [{ token: r.device_token, ...msg }]);
          const res = await this.pinnedCall(call.url, {
            method: 'POST', headers: call.headers, body: call.body,
          });
          const out = parseOneSignalResult(res.json);
          const cls = classifyPushOutcome(out.ok ? 200 : res.status, res.headers['retry-after'] ?? null);
          this.log.log(`push onesignal outcome=${cls.kind} status=${cls.status} reason=${cls.reason}`);
          await mark(r.sub_id, r.newest,
            cls.kind === 'delivered' ? 'ok' : cls.kind === 'prune_token' ? 'gone'
              : cls.kind === 'retry' ? 'retry' : 'dead', cls.reason, cls.retryAfterSeconds);
        } catch {
          await mark(r.sub_id, r.newest, 'retry', 'provider_unreachable');
        }
      }
    }
    return { sent, failed };
  }

  /**
   * Expo receipts sync (point 6): paginated stored receipt ids are fetched from
   * exp.host through pinned HTTPS and applied locally — DeviceNotRegistered
   * prunes the subscription, ok clears the receipt, errors count as failures.
   * No secret or token is logged.
   */
  async syncExpoReceipts(): Promise<{ checked: number; pruned: number; failed: number }> {
    const cfg = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('web_push'));
      const rows = await tx.$queryRaw<{ r: Record<string, { enabled?: boolean; secret_enc?: string }> }[]>(
        Prisma.sql`SELECT push_provider_config_for_sender() AS r`);
      return rows[0]?.r ?? {};
    }).catch(() => ({} as Record<string, { enabled?: boolean; secret_enc?: string }>));
    const key = parseEncKey(this.config.totpEncKey);
    let secret: string | null = null;
    if (cfg.expo?.secret_enc && key) {
      try { secret = decryptSecret(key, 'push-provider:expo', cfg.expo.secret_enc).toString('utf8'); } catch { secret = null; }
    }
    if (cfg.expo?.enabled !== true || !secret) return { checked: 0, pruned: 0, failed: 0 };
    let checked = 0; let pruned = 0; let failed = 0;
    for (let page = 0; page < 10; page++) {
      const due = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('web_push'));
        return tx.$queryRaw<{ sub_id: string; receipt_id: string }[]>(
          Prisma.sql`SELECT sub_id, receipt_id FROM push_expo_receipts_due(100::int)`);
      });
      if (due.length === 0) break;
      const call = expoReceiptCall(due.map((d) => d.receipt_id));
      const res = await this.pinnedCall(call.url, {
        method: 'POST',
        headers: { ...call.headers, authorization: `Bearer ${secret}` }, body: call.body,
      });
      if (!res.ok) break;
      const receipts = new Map(parseExpoReceipts(res.json).map((r) => [r.id, r]));
      for (const d of due) {
        const r = receipts.get(d.receipt_id);
        if (!r) continue;
        checked++;
        const cls = r.ok ? classifyPushOutcome(200) : classifyPushOutcome(400, null, r.errorCode);
        const outcome = cls.kind === 'delivered' ? 'ok' : cls.kind === 'prune_token' ? 'gone' : cls.kind === 'retry' ? 'retry' : 'dead';
        if (outcome === 'gone') pruned++; else if (outcome !== 'ok') failed++;
        this.log.log(`push expo receipt outcome=${cls.kind} reason=${cls.reason}`);
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('web_push'));
          await tx.$executeRaw(Prisma.sql`SELECT push_expo_receipt_mark(${d.sub_id}::uuid, ${outcome}::text)`);
        });
      }
      if (due.length < 100) break;
    }
    return { checked, pruned, failed };
  }

  /** Incoming subscriptions, cursor-paginated, token masked (point 6). */
  async providerSubscriptions(auth: AuthContext, provider: string, limit: number, cursor?: string) {
    if (cursor && !/^[0-9a-f-]{36}$/i.test(cursor)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Invalid cursor.' });
    }
    if (!['web', 'expo', 'onesignal'].includes(provider)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Unknown push provider.' });
    }
    return this.registers.call<Record<string, unknown>>(auth,
      Prisma.sql`SELECT push_provider_subscriptions_json(${provider}::text, ${Math.max(1, Math.min(limit || 50, 200))}::int, ${cursor ?? null}::uuid) AS r`);
  }

  /**
   * OneSignal inbound sync (point 6): page the app's subscriptions from
   * api.onesignal.com through pinned HTTPS and prune local OneSignal rows
   * the provider reports disabled/invalid. Pagination is bounded per pass
   * (10 pages of 300) and resumes next pass; no token is logged.
   */
  async syncOneSignalSubscriptions(): Promise<{ checked: number; pruned: number }> {
    const cfg = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('web_push'));
      const rows = await tx.$queryRaw<{ r: Record<string, { enabled?: boolean; app_id?: string; secret_enc?: string }> }[]>(
        Prisma.sql`SELECT push_provider_config_for_sender() AS r`);
      return rows[0]?.r ?? {};
    }).catch(() => ({} as Record<string, { enabled?: boolean; app_id?: string; secret_enc?: string }>));
    const key = parseEncKey(this.config.totpEncKey);
    let secret: string | null = null;
    if (cfg.onesignal?.secret_enc && key) {
      try { secret = decryptSecret(key, 'push-provider:onesignal', cfg.onesignal.secret_enc).toString('utf8'); } catch { secret = null; }
    }
    if (cfg.onesignal?.enabled !== true || !secret || !cfg.onesignal?.app_id) return { checked: 0, pruned: 0 };
    let checked = 0; let pruned = 0;
    for (let page = 0; page < 10; page++) {
      const call = oneSignalSubscriptionsCall(
        { appId: String(cfg.onesignal.app_id), restApiKey: secret }, 300, page * 300);
      const res = await this.pinnedCall(call.url, { method: 'GET', headers: call.headers });
      if (!res.ok) break;
      const subs = parseOneSignalSubscriptions(res.json);
      if (subs.length === 0) break;
      checked += subs.length;
      const gone = subs.filter((s) => s.invalid || !s.enabled).map((s) => s.id);
      if (gone.length > 0) {
        const rows = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('web_push'));
          return tx.$queryRaw<{ r: { pruned?: number } }[]>(
            Prisma.sql`SELECT push_onesignal_prune(${gone}::text[]) AS r`);
        });
        pruned += Number(rows[0]?.r?.pruned ?? 0);
      }
      if (subs.length < 300) break;
    }
    return { checked, pruned };
  }

  /** Admin sync now: Expo receipts + OneSignal subscriptions applied locally (point 6). */
  async syncProviders(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    parse(providerTestSchema, raw);
    await this.providerConfig(auth);
    const receipts = await this.syncExpoReceipts();
    const onesignal = await this.syncOneSignalSubscriptions();
    return { ok: true, receipts, onesignal };
  }

  /** One pass of the sender. Returns how many browsers were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
    await this.refreshTransport();
    if (!this.enabled || this.busy) return { sent: 0, failed: 0 };
    this.busy = true;
    try {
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
        let outcome: 'ok' | 'gone' | 'retry' | 'dead' = 'ok';
        let reasonCode = 'accepted'; let retryAfter: number | null = null;
        if (pushEndpointProblem(r.endpoint)) {
          outcome = 'gone'; reasonCode = 'endpoint_refused';
        } else if (this.selfHealing && await this.selfHealing.isSuppressed('web_push', 'web_push', r.endpoint)) {
          outcome = 'gone'; reasonCode = 'suppressed';
        } else try {
          await this.send({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, PUSH_PAYLOAD);
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode ?? 0;
          const headers = (e as { headers?: Record<string, string> }).headers;
          const cls = classifyPushOutcome(code, headers?.['retry-after'] ?? null);
          outcome = cls.kind === 'prune_token' ? 'gone' : cls.kind === 'retry' ? 'retry' : 'dead';
          reasonCode = cls.reason; retryAfter = cls.retryAfterSeconds;
          if (cls.kind === 'retry') this.log.warn(`web push retryable ${cls.status} retry_after=${cls.retryAfterSeconds ?? ''}`);
        }
        // 9470: push_mark checks the signed web_push job context
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('web_push'));
          await tx.$executeRaw(Prisma.sql`SELECT push_mark(${r.sub_id}::uuid, ${r.newest}::timestamptz, ${outcome}::text, ${reasonCode}::text, ${retryAfter}::int)`);
          if (outcome === 'gone' && this.selfHealing) {
            await this.selfHealing.recordSendFailure('web_push', 'web_push', r.endpoint,
              'gone', 'web_push', reasonCode, r.sub_id);
          }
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
