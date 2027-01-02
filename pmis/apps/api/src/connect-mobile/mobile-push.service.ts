import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { connect as http2Connect } from 'node:http2';
import { Prisma } from '../generated/prisma/client';
import { applyContext, jobContext } from '../common/context';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import {
  apnsPayload, apnsProviderToken, fcmMessage, fcmOAuthAssertion, openPushKey, parseFcmServiceAccount,
  type FcmServiceAccount, type MobilePushData,
} from '../common/push-crypto';
import { emitMobileOutbox } from './mobile-outbox';
import { pinnedLookup, resolveWebhookUrl, requestPinnedHttpsBody } from '../integrations/pinned-https';
import { sanitizePushPayload } from './mobile-role-companion.rules';
import { apnsPushHost, pushPinnedHostProblem } from '../push/push-delivery';

const MOBILE_PUSH_EVERY_MS = 30_000;
const MOBILE_PUSH_BATCH = 50;
const MOBILE_PUSH_JOB = 'connect_mobile_push';

export interface MobilePushConfig {
  enabled: boolean;
  kill_switch: boolean;
  push_enabled: boolean;
  push_apns_enabled: boolean;
  push_fcm_enabled: boolean;
  push_apns_sandbox: boolean;
  push_apns_team_id: string;
  push_apns_key_id: string;
  push_fcm_project_id: string;
  push_bundle_id: string;
}

interface Due {
  device_row_id: string;
  platform: 'ios' | 'android';
  push_token: string;
  newest: string;
  n: number;
  kind: string;
  notification_id: string;
}

type MobilePushOutcome = 'ok' | 'gone' | 'failed';
/** One provider send. Replaced in tests; the defaults speak HTTP/2 to APNs and HTTPS to FCM. */
export type ApnsSend = (args: { sandbox: boolean; token: string; providerToken: string; bundleId: string; payload: string }) => Promise<MobilePushOutcome>;
export type FcmSend = (args: { projectId: string; accessToken: string; token: string; data: MobilePushData }) => Promise<MobilePushOutcome>;
export type FcmTokenExchange = (assertion: string) => Promise<string>;

async function defaultApnsSend(args: Parameters<ApnsSend>[0]): Promise<MobilePushOutcome> {
  const host = apnsPushHost(args.sandbox);
  if (pushPinnedHostProblem('apns', host)) return 'failed';
  // DNS pinning (package 23 point 7): resolve the fixed Apple host once,
  // refuse non-public answers, and connect only to the validated addresses.
  const resolved = await resolveWebhookUrl(host);
  if ('error' in resolved) return 'failed';
  return new Promise<MobilePushOutcome>((resolve) => {
    const client = http2Connect(host, {
      lookup: pinnedLookup(resolved.target.addresses) as never,
      servername: resolved.target.host,
    });
    const done = (o: MobilePushOutcome) => { try { client.close(); } catch { /* already closed */ } resolve(o); };
    client.on('error', () => done('failed'));
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${encodeURIComponent(args.token)}`,
      authorization: `bearer ${args.providerToken}`,
      'apns-topic': args.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    });
    req.setTimeout(15_000, () => { req.close(); done('failed'); });
    let status = 0;
    let body = '';
    req.on('response', (headers) => { status = Number(headers[':status'] ?? 0); });
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8').slice(0, 2048); });
    req.on('end', () => {
      if (status === 200) return done('ok');
      // 410 Unregistered, and a token that is not for this topic, will never work again.
      if (status === 410 || body.includes('BadDeviceToken') || body.includes('DeviceTokenNotForTopic')) return done('gone');
      return done('failed');
    });
    req.on('error', () => done('failed'));
    req.end(args.payload);
  });
}

/** Pinned HTTPS to fixed Google hosts only (SSRF/DNS-rebinding, package 23 point 7). */
async function pinnedGoogle(url: string, headers: Record<string, string>, body: string) {
  const problem = pushPinnedHostProblem('fcm', url);
  if (problem) throw new Error(`fcm host not allowed (${problem})`);
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) throw new Error(`fcm host refused: ${resolved.error}`);
  return requestPinnedHttpsBody(resolved.target, {
    method: 'POST', headers, body, timeoutMs: 15_000, maxResponseBytes: 1_048_576,
  });
}

async function defaultFcmTokenExchange(assertion: string): Promise<string> {
  const res = await pinnedGoogle('https://oauth2.googleapis.com/token',
    { 'content-type': 'application/x-www-form-urlencoded' },
    new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString());
  if (res.status < 200 || res.status >= 300) throw new Error(`FCM token exchange failed (${res.status})`);
  const v = JSON.parse(res.body.toString('utf8')) as { access_token?: string };
  if (!v.access_token) throw new Error('FCM token exchange returned no access token');
  return v.access_token;
}

async function defaultFcmSend(args: Parameters<FcmSend>[0]): Promise<MobilePushOutcome> {
  try {
    const res = await pinnedGoogle(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(args.projectId)}/messages:send`,
      { authorization: `Bearer ${args.accessToken}`, 'content-type': 'application/json' },
      JSON.stringify(fcmMessage(args.token, args.data)));
    if (res.status >= 200 && res.status < 300) return 'ok';
    const body = res.body.toString('utf8').slice(0, 4096);
    if (res.status === 404 || body.includes('UNREGISTERED') || body.includes('registration-token-not-registered')) return 'gone';
    return 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * Connect Mobile push sender (migration 9732): APNs for iOS, FCM for Android, behind the mobile.features switches
 * (module, kill switch, push, per-provider; all off by default) and an admin-entered provider key. It wakes a device
 * when its person has new unread notifications in the central notifications unit; the payload carries type and IDs
 * only, and quiet hours hold the push in the due door. Runs only when JOBS_ENABLED is on.
 */
@Injectable()
export class MobilePushService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('MobilePush');
  private busy = false;
  private apnsJwt: { token: string; madeAt: number; keyId: string } | null = null;
  private fcmAccess: { token: string; madeAt: number; clientEmail: string } | null = null;
  /** Replaced in tests. */
  apnsSend: ApnsSend = defaultApnsSend;
  fcmSend: FcmSend = defaultFcmSend;
  fcmTokenExchange: FcmTokenExchange = defaultFcmTokenExchange;

  constructor(
    private readonly db: DbService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('mobile_push', MOBILE_PUSH_EVERY_MS, () =>
      gated(this.db, 'mobile_push', () => this.sendDue()).catch((e: unknown) => this.log.warn(`mobile push failed: ${e instanceof Error ? e.message : 'error'}`)));
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister('mobile_push');
  }

  /** The sender configuration and the unsealed provider keys, read as the signed job. Keys never leave this process. */
  private async load(): Promise<{ cfg: MobilePushConfig; apnsKey: string | null; fcmAccount: FcmServiceAccount | null; testOk: { apns: boolean; fcm: boolean } }> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext(MOBILE_PUSH_JOB));
      const cfgRows = await tx.$queryRaw<{ r: MobilePushConfig }[]>(Prisma.sql`SELECT mobile_push_config() AS r`);
      const secretRows = await tx.$queryRaw<{ provider: string; sealed: string }[]>(Prisma.sql`SELECT provider, sealed FROM mobile_push_secrets_for_sender()`);
      const sealed = new Map(secretRows.map((r) => [r.provider, r.sealed]));
      let apnsKey: string | null = null;
      let fcmAccount: FcmServiceAccount | null = null;
      const apnsSealed = sealed.get('apns');
      if (apnsSealed) {
        try { apnsKey = openPushKey(this.config.totpEncKey, 'apns', apnsSealed); }
        catch { this.log.warn('the stored APNs key does not unseal; APNs stays off'); }
      }
      const fcmSealed = sealed.get('fcm');
      if (fcmSealed) {
        try { fcmAccount = parseFcmServiceAccount(openPushKey(this.config.totpEncKey, 'fcm', fcmSealed)); }
        catch { this.log.warn('the stored FCM key does not unseal; FCM stays off'); }
      }
      const testRows = await tx.$queryRaw<{ r: { apns?: { matches?: boolean; ok?: boolean }; fcm?: { matches?: boolean; ok?: boolean } } }[]>(
        Prisma.sql`SELECT mobile_push_test_state() AS r`).catch((err: unknown) => { this.log.warn(`[p1] swallowed error in mobile-push.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return []; });
      const t = testRows[0]?.r;
      return { cfg: cfgRows[0]!.r, apnsKey, fcmAccount,
        testOk: { apns: t?.apns?.ok === true && t?.apns?.matches === true,
                  fcm: t?.fcm?.ok === true && t?.fcm?.matches === true } };
    });
  }

  private apnsToken(cfg: MobilePushConfig, apnsKey: string): string {
    const now = Math.floor(Date.now() / 1000);
    if (this.apnsJwt && this.apnsJwt.keyId === cfg.push_apns_key_id && now - this.apnsJwt.madeAt < 50 * 60) return this.apnsJwt.token;
    const token = apnsProviderToken(cfg.push_apns_team_id, cfg.push_apns_key_id, apnsKey, now);
    this.apnsJwt = { token, madeAt: now, keyId: cfg.push_apns_key_id };
    return token;
  }

  private async fcmAccessToken(account: FcmServiceAccount): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.fcmAccess && this.fcmAccess.clientEmail === account.clientEmail && now - this.fcmAccess.madeAt < 50 * 60) return this.fcmAccess.token;
    const token = await this.fcmTokenExchange(fcmOAuthAssertion(account, now));
    this.fcmAccess = { token, madeAt: now, clientEmail: account.clientEmail };
    return token;
  }

  /** One pass of the sender. Returns how many devices were pushed and how many failed. */
  async sendDue(): Promise<{ sent: number; failed: number }> {
    if (this.busy) return { sent: 0, failed: 0 };
    this.busy = true;
    try {
      const { cfg, apnsKey, fcmAccount, testOk } = await this.load();
      // Use-gate (point 4): a provider sends only while a recorded successful
      // Test Connection matches the exact current fingerprint; rotating a
      // sealed key or changing ids stops sending until a fresh test passes.
      const apnsReady = cfg.push_apns_enabled && !!apnsKey && cfg.push_apns_team_id !== '' && cfg.push_apns_key_id !== '' && testOk.apns;
      const fcmReady = cfg.push_fcm_enabled && !!fcmAccount && testOk.fcm;
      if (!cfg.enabled || cfg.kill_switch || !cfg.push_enabled || (!apnsReady && !fcmReady)) return { sent: 0, failed: 0 };
      const rows = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext(MOBILE_PUSH_JOB));
        return tx.$queryRaw<Due[]>(Prisma.sql`
          SELECT device_row_id::text AS device_row_id, platform, push_token, newest::text AS newest, n, kind,
                 notification_id::text AS notification_id
          FROM mobile_push_due(${MOBILE_PUSH_BATCH}::int)`);
      });
      const due = rows.filter((r) => (r.platform === 'ios' ? apnsReady : fcmReady));
      if (due.length === 0) return { sent: 0, failed: 0 };
      const id = await this.runs.start(MOBILE_PUSH_JOB);
      let sent = 0;
      let failed = 0;
      for (const r of due) {
        // Item 109: the alert leaving the server is sanitized to a bare
        // kind code plus the notification identifier; no title or record
        // content ever rides in the APNs/FCM payload.
        const clean = sanitizePushPayload({ kind: r.kind, recordId: r.notification_id });
        const data: MobilePushData = { type: clean.kind, entityId: clean.recordId, routeId: 'notifications' };
        let outcome: MobilePushOutcome = 'failed';
        try {
          outcome = r.platform === 'ios'
            ? await this.apnsSend({
                sandbox: cfg.push_apns_sandbox, token: r.push_token,
                providerToken: this.apnsToken(cfg, apnsKey as string),
                bundleId: cfg.push_bundle_id, payload: apnsPayload(data),
              })
            : await this.fcmSend({
                projectId: (fcmAccount as FcmServiceAccount).projectId,
                accessToken: await this.fcmAccessToken(fcmAccount as FcmServiceAccount),
                token: r.push_token, data,
              });
        } catch {
          outcome = 'failed';
        }
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext(MOBILE_PUSH_JOB));
          await tx.$executeRaw(Prisma.sql`SELECT mobile_push_mark(${r.device_row_id}::uuid, ${r.newest}::timestamptz, ${outcome}::text)`);
          // Delivery log (point 7/9): outcome only, no token or payload; a
          // log refusal never rolls back the cursor mark above.
          await tx.$executeRaw`SAVEPOINT mobile_push_log`;
          try {
            await tx.$executeRaw(Prisma.sql`SELECT push_record_outcome(${r.device_row_id}::uuid, ${r.platform === 'ios' ? 'apns' : 'fcm'}::text, ${outcome === 'ok' ? 'ok' : outcome === 'gone' ? 'gone' : 'retry'}::text, ${outcome}::text)`);
            await tx.$executeRaw`RELEASE SAVEPOINT mobile_push_log`;
          } catch {
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT mobile_push_log`;
          }
          if (outcome === 'ok') {
            // Item 115: the delivered alert emits mobile.push.alerted
            // into the existing automation Outbox in this same signed
            // job transaction; IDs only, deduped per device+newest
            // notification, off until the automation switches are on.
            // Behind a savepoint: an intake refusal never rolls back
            // the cursor mark and re-alerts the device.
            await emitMobileOutbox(async (e) => {
              await tx.$executeRaw`SAVEPOINT mobile_push_outbox`;
              try {
                const rows = await tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`
                  SELECT automation_emit_event(${e.source}::text, ${e.event}::text,
                    ${JSON.stringify(e.subject)}::jsonb, ${e.dedupeKey}::text) AS r`);
                await tx.$executeRaw`RELEASE SAVEPOINT mobile_push_outbox`;
                return rows[0]?.r;
              } catch (err) {
                await tx.$executeRaw`ROLLBACK TO SAVEPOINT mobile_push_outbox`;
                throw err;
              }
            }, 'mobile.push.alerted', r.notification_id,
            `${r.device_row_id}:${r.newest}`,
            { notification_id: r.notification_id, device_id: r.device_row_id });
          }
        });
        if (outcome === 'ok') sent++; else failed++;
      }
      await this.runs.finish(id, failed > 0 ? 'failed' : 'ok', sent, failed > 0 ? `${failed} mobile push(es) failed` : null, { sent, failed });
      return { sent, failed };
    } finally {
      this.busy = false;
    }
  }

  /**
   * One real test push to the requesting admin's own registered devices (activation proof for
   * FCM/APNs): the same sealed keys, switches and IDs-only payload as the sender, no cursor
   * movement and no other person's device. Authorization (settings admin + step-up) and the
   * own-device list are the caller's; a switched-off module/provider or a missing sealed key
   * sends nothing and says so per provider. Server environment keys are never read: the sealed
   * settings entry is the only source, so an empty entry fails closed.
   */
  async sendTest(devices: { platform: 'ios' | 'android'; push_token: string }[]): Promise<{
    apns: { devices: number; sent: number; failed: number; detail: string };
    fcm: { devices: number; sent: number; failed: number; detail: string };
  }> {
    const { cfg, apnsKey, fcmAccount } = await this.load();
    const clean = sanitizePushPayload({ kind: 'test', recordId: 'test' });
    const data: MobilePushData = { type: clean.kind, entityId: clean.recordId, routeId: 'notifications' };
    const off = cfg.kill_switch;
    const run = async (platform: 'ios' | 'android', ready: boolean, missing: string,
      send: (token: string) => Promise<MobilePushOutcome>) => {
      const mine = devices.filter((x) => x.platform === platform);
      if (off) return { devices: mine.length, sent: 0, failed: 0, detail: 'The mobile kill switch is on.' };
      if (!ready) return { devices: mine.length, sent: 0, failed: 0, detail: missing };
      if (mine.length === 0) return { devices: 0, sent: 0, failed: 0, detail: 'No registered device of yours on this platform. Open the app on your device first.' };
      let sent = 0; let failed = 0;
      for (const x of mine) {
        let outcome: MobilePushOutcome;
        try { outcome = await send(x.push_token); } catch { outcome = 'failed'; }
        if (outcome === 'ok') sent++; else failed++;
      }
      return { devices: mine.length, sent, failed,
        detail: failed === 0 ? 'Test push sent to your device.' : 'The provider refused the test push for a device.' };
    };
    // Test-before-enable (point 4): the sealed key + ids are enough; the
    // provider switch itself is what the recorded test then unlocks.
    const apnsReady = !!apnsKey && cfg.push_apns_team_id !== '' && cfg.push_apns_key_id !== '';
    const fcmReady = !!fcmAccount;
    return {
      apns: await run('ios', apnsReady,
        'APNs test refused: no APNs key is entered yet. Enter the .p8 key, team id and key id first.',
        (token) => this.apnsSend({ sandbox: cfg.push_apns_sandbox, token,
          providerToken: this.apnsToken(cfg, apnsKey as string),
          bundleId: cfg.push_bundle_id, payload: apnsPayload(data) })),
      fcm: await run('android', fcmReady,
        'No FCM service account is entered yet. Enter it first.',
        async (token) => this.fcmSend({ projectId: (fcmAccount as FcmServiceAccount).projectId,
          accessToken: await this.fcmAccessToken(fcmAccount as FcmServiceAccount), token, data })),
    };
  }
}
