import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from '../../jobs/unified-scheduler';
import { Prisma } from '../../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../../access/access.service';
import type { AuthContext } from '../../auth/auth.types';
import { applyContext, jobContext } from '../../common/context';
import { problems } from '../../common/problem';
import { decryptSecret, encryptSecret, parseEncKey } from '../../common/totp';
import { parse, uuidSchema } from '../../common/zod';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbService } from '../../db/db.service';
import { DbDoorService } from '../../platform/db-door';
import { JobRunsService } from '../../jobs/job-runs.service';
import { gated } from '../../jobs/job-gate';
import { IntegrationFrameworkService } from '../framework/integration-framework.service';
import {
  feedbackDedupKey, healthState, isSuppressionChannel, maskIdentity, normaliseFeedback,
  normaliseIdentity, selfHealingSettings, selfHealingSettingsSchema,
  suppressionSettings, suppressionSettingsSchema, verifyFeedbackSignature,
  type FeedbackKind,
} from './suppression';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  suppression: suppressionSettingsSchema.optional(),
  self_healing: selfHealingSettingsSchema.optional(),
  feedback_secret: z.string().trim().min(16).max(400).optional(),
  clear_feedback_secret: z.boolean().default(false),
  version: z.number().int().min(1).optional(),
  reason,
}).strict().refine((b) => b.suppression || b.self_healing || b.feedback_secret || b.clear_feedback_secret,
  { message: 'Nothing to save.' });
const suppressBody = z.object({
  channel: z.string().trim().min(3).max(50),
  identity: z.string().trim().min(3).max(2048),
  kind: z.enum(['hard_bounce', 'soft_bounce', 'complaint', 'dropped', 'invalid_recipient',
    'blocked', 'unsubscribed', 'gone', 'manual']).default('manual'),
  reason,
}).strict();
const reasonBody = z.object({ reason }).strict();
const replayBody = z.object({ limit: z.number().int().min(1).max(500).default(50), reason }).strict();

const TICK_MS = 60_000;

/**
 * Items 03 + AUTO-01 (migration 12702): the unified suppression admin
 * doors, the signed provider-feedback intake for every channel, and the
 * connector self-healing loop. The loop runs on the registered
 * `connector_self_healing` job (gated + single-operation locked like
 * every background pass) at the configured tick interval: it refreshes
 * expiring OAuth tokens before use through the framework engine, probes
 * open circuits, sweeps dead letters through the existing 99994 doors,
 * expires suppressions and records a health snapshot per connector with
 * audit + admin alert on a state change. Nothing here sends a message;
 * send paths ask `outbound_is_suppressed` and feed permanent failures
 * back through `recordSendFailure`.
 */
@Injectable()
export class SelfHealingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('SelfHealing');
  private busy: Promise<unknown> | null = null;
  private lastTickAt = 0;
  private feedbackWindow: number[] = [];

  constructor(
    private readonly db: DbService,
    private readonly doorSvc: DbDoorService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    private readonly framework: IntegrationFrameworkService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('connector_self_healing', TICK_MS, () =>
      gated(this.db, 'connector_self_healing', () => this.tick())
        .catch((e: unknown) => this.log.warn(`self-healing tick failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`)));
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('connector_self_healing');
    if (this.busy) await this.busy.catch(() => undefined);
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest('The encryption key is not configured.');
    return k;
  }

  /**
   * The two settings keys, read under the caller's existing signed job
   * context in its own transaction. Both callers are session-less: the
   * feedback webhook is @Public (its secret and recording already run as
   * ext_verify) and the loop is the registered connector_self_healing job.
   * Since the V14 RLS true-closure sweep (202701010201) settings rows are
   * invisible to a no-actor read, so the old plain-client read answered
   * absent -- feedback_enabled read false and every webhook was refused 404
   * even when an admin had enabled it, and the loop read itself disabled.
   * No RLS policy is loosened for the no-actor path.
   */
  private async settings(job: string): Promise<{ suppression: ReturnType<typeof suppressionSettings>; healing: ReturnType<typeof selfHealingSettings> }> {
    const by = await this.doorSvc.jobDoorJ<Record<string, unknown> | null>(job,
      Prisma.sql`SELECT jsonb_object_agg(key, value) AS j FROM settings
        WHERE key IN ('outbound.suppression', 'integrations.self_healing')`);
    return {
      suppression: suppressionSettings(by?.['outbound.suppression']),
      healing: selfHealingSettings(by?.['integrations.self_healing']),
    };
  }

  /** One job-context door call in its own transaction, through the one database door (decision 520 area 4). */
  private async jobDoor<T>(job: string, sql: Prisma.Sql): Promise<T> {
    return this.doorSvc.rawDoorJInOwnTransaction<T>(
      (tx) => applyContext(tx, jobContext(job)), sql);
  }

  // ------------------------------------------------------------- admin doors
  async overview(_auth: AuthContext): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'view')
      .catch(() => this.access.requireAdmin('admin.settings', 'view'));
    const r = await this.doorSvc.doorJ<Json>(Prisma.sql`SELECT outbound_suppression_overview() AS j`);
    const h = await this.doorSvc.doorJ<Json>(Prisma.sql`SELECT connector_health_overview() AS j`);
    return { ...r, health: h };
  }

  async saveSettings(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(settingsBody, raw);
    let out: Json = {};
    if (b.suppression || b.feedback_secret || b.clear_feedback_secret) {
      const value: Json = { ...(b.suppression ?? suppressionSettings(undefined)) };
      if (b.feedback_secret) {
        value.feedback_secret_enc = encryptSecret(this.key(), 'outbound-feedback', Buffer.from(b.feedback_secret, 'utf8'));
      } else if (b.clear_feedback_secret) {
        value.feedback_secret_enc = '';
      }
      const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
        SELECT admin_save_suppression_settings('outbound.suppression'::text, ${JSON.stringify(value)}::jsonb,
          ${b.reason}::text, ${b.version ?? null}::int) AS j`);
      out = { ...out, suppression: r };
    }
    if (b.self_healing) {
      const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
        SELECT admin_save_suppression_settings('integrations.self_healing'::text,
          ${JSON.stringify(b.self_healing)}::jsonb, ${b.reason}::text, ${null}::int) AS j`);
      out = { ...out, self_healing: r };
    }
    return out;
  }

  /** Manual suppression entry (admin, reason, audited in the door). */
  async suppress(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(suppressBody, raw);
    if (!isSuppressionChannel(b.channel)) {
      throw problems.validation([{ path: '/channel', code: 'invalid', message: 'A known outbound channel.' }]);
    }
    const identity = normaliseIdentity(b.channel, b.identity);
    if (!identity) {
      throw problems.validation([{ path: '/identity', code: 'invalid', message: 'A recipient identity of this channel.' }]);
    }
    const event = {
      channel: b.channel, kind: b.kind as FeedbackKind, identity,
      provider: 'manual', providerMessageId: null, detail: b.reason,
    };
    const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT outbound_record_feedback(${b.channel}::text, ${b.kind}::text, ${identity}::text,
        ${maskIdentity(b.channel, identity)}::text, 'manual'::text, ${null}::text,
        ${b.reason}::text, ${feedbackDedupKey(event, `${Date.now()}|${b.reason}`)}::text,
        'manual'::text) AS j`);
    return r;
  }

  async release(_auth: AuthContext, id: string, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const sid = parse(uuidSchema, id);
    const b = parse(reasonBody, raw);
    const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_release_suppression(${sid}::uuid, ${b.reason}::text) AS j`);
    return r;
  }

  async replayDlq(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(replayBody, raw);
    const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_dlq_replay(${b.limit}::int, ${b.reason}::text) AS j`);
    return r;
  }

  async resetCircuit(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    const b = parse(z.object({ key: z.string().trim().min(3).max(200), reason }).strict(), raw);
    const r = await this.doorSvc.doorJ<Json>(Prisma.sql`
      SELECT admin_integration_circuit_reset(${b.key}::text, ${b.reason}::text) AS j`);
    return r;
  }

  /** Run one self-healing pass now (admin override; same code as the tick). */
  async runNow(_auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('admin.integrations', 'edit')
      .catch(() => this.access.requireAdmin('admin.settings', 'edit'));
    parse(reasonBody, raw);
    this.lastTickAt = 0;
    return this.tick(true) as Promise<Json>;
  }

  // ------------------------------------------------------- feedback intake
  /**
   * Signed provider feedback for one channel (public route; the HMAC
   * secret the admin sealed in Settings is the proof, rate-limited,
   * off until feedback_enabled and a secret are set). Unknown payload
   * shapes record nothing and answer 422, never a guess.
   */
  async feedbackWebhook(
    channel: string, rawBody: string, signature: string | undefined,
    timestamp: string | undefined, provider: string,
  ): Promise<Json> {
    if (!isSuppressionChannel(channel)) throw problems.notFound();
    const { suppression } = await this.settings('ext_verify');
    if (!suppression.enabled || !suppression.feedback_enabled) throw problems.notFound();
    const now = Date.now();
    this.feedbackWindow = this.feedbackWindow.filter((t) => now - t < 60_000);
    if (this.feedbackWindow.length >= suppression.feedback_rate_per_minute) {
      throw problems.validation([{ path: '/rate', code: 'invalid', message: 'Feedback rate limit.' }]);
    }
    this.feedbackWindow.push(now);
    const enc = await this.jobDoor<string | null>('ext_verify',
      Prisma.sql`SELECT outbound_feedback_secret_enc() AS j`).catch(() => null);
    if (!enc) throw problems.notFound();
    let secret: string;
    try {
      secret = decryptSecret(this.key(), 'outbound-feedback', enc).toString('utf8');
    } catch {
      throw problems.notFound();
    }
    if (!verifyFeedbackSignature(secret, timestamp, rawBody, signature, now)) {
      throw problems.validation([{ path: '/signature', code: 'invalid', message: 'Bad feedback signature.' }]);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody) as unknown;
    } catch {
      throw problems.validation([{ path: '/body', code: 'invalid', message: 'JSON body required.' }]);
    }
    const events = normaliseFeedback(channel, provider || 'generic', payload);
    if (events.length === 0) {
      throw problems.validation([{ path: '/body', code: 'invalid', message: 'Unrecognised feedback payload.' }]);
    }
    const results: Json[] = [];
    for (const e of events) {
      results.push(await this.jobDoor<Json>('ext_verify', Prisma.sql`
        SELECT outbound_record_feedback(${e.channel}::text, ${e.kind}::text, ${e.identity}::text,
          ${maskIdentity(e.channel, e.identity)}::text, ${e.provider}::text,
          ${e.providerMessageId}::text, ${e.detail}::text,
          ${feedbackDedupKey(e, rawBody)}::text, 'webhook'::text) AS j`));
    }
    return { channel, recorded: results.filter((r) => r.recorded === true).length, results };
  }

  /**
   * A permanent send answer feeds the same list (called by the outbound,
   * mail and push workers). Best-effort: a feedback failure never fails
   * the send mark that already happened.
   */
  async recordSendFailure(
    job: string, channel: string, identity: string, kind: FeedbackKind,
    provider: string, detail: string, messageId: string | null,
  ): Promise<void> {
    const ident = normaliseIdentity(channel, identity);
    if (!ident || !isSuppressionChannel(channel)) return;
    const event = { channel, kind, identity: ident, provider, providerMessageId: messageId, detail };
    await this.jobDoor<Json>(job, Prisma.sql`
      SELECT outbound_record_feedback(${channel}::text, ${kind}::text, ${ident}::text,
        ${maskIdentity(channel, ident)}::text, ${provider}::text, ${messageId}::text,
        ${detail}::text, ${feedbackDedupKey(event, `${messageId ?? ''}|${detail}`)}::text,
        'send_failure'::text) AS j`).catch((e: unknown) => {
      this.log.warn(`suppression feedback failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`);
    });
  }

  /** Claim-time suppression check for a worker (job context). */
  async isSuppressed(job: string, channel: string, identity: string): Promise<boolean> {
    try {
      return await this.jobDoor<boolean>(job,
        Prisma.sql`SELECT outbound_is_suppressed(${channel}::text, ${identity}::text) AS j`);
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------ the loop
  tick(force = false): Promise<Json> {
    if (this.busy) return this.busy as Promise<Json>;
    const p = this.pass(force).finally(() => { this.busy = null; });
    this.busy = p;
    return p;
  }

  private async pass(force: boolean): Promise<Json> {
    const { healing } = await this.settings('connector_self_healing').catch(() => ({
      suppression: suppressionSettings(undefined), healing: selfHealingSettings(undefined),
    }));
    if (!healing.enabled) return { skipped: 'disabled' };
    const now = Date.now();
    if (!force && now - this.lastTickAt < healing.tick_minutes * 60_000) return { skipped: 'interval' };
    this.lastTickAt = now;
    const run = await this.runs.start('connector_self_healing');
    const out: Json = { oauth_refreshed: 0, oauth_failed: 0, probed: 0, dlq_requeued: 0, expired: 0, suppression_synced: 0 };
    try {
      if (healing.oauth_auto_refresh) {
        const due = await this.jobDoor<Json>('connector_self_healing', Prisma.sql`
          SELECT self_healing_oauth_due(${healing.oauth_lead_minutes}::int,
            ${healing.oauth_max_per_tick}::int) AS j`).catch(() => ({ items: [] }) as Json);
        const items = Array.isArray(due.items) ? (due.items as Json[]) : [];
        for (const item of items) {
          const key = String(item.key ?? '');
          if (!key) continue;
          try {
            await this.framework.oauthRefreshAuto(key);
            out.oauth_refreshed = Number(out.oauth_refreshed) + 1;
            await this.recordHealth(key, 'ok', { oauth: 'refreshed' });
          } catch (e) {
            out.oauth_failed = Number(out.oauth_failed) + 1;
            await this.recordHealth(key, 'down', {
              oauth: 'refresh_failed',
              error: e instanceof Error ? e.message.slice(0, 300) : 'refresh failed',
            });
          }
        }
      }
      if (healing.circuit_probe) {
        out.probed = await this.framework.probeOpenCircuits(healing.oauth_max_per_tick)
          .catch(() => 0);
      }
      if (healing.dlq_auto_replay) {
        const n = await this.jobDoor<number>('outbound_send',
          Prisma.sql`SELECT outbound_deadletter_auto() AS j`).catch(() => 0);
        const m = await this.jobDoor<number>('integration_tick',
          Prisma.sql`SELECT integration_dlq_requeue_due() AS j`).catch(() => 0);
        out.dlq_requeued = Math.min(Number(n ?? 0) + Number(m ?? 0), healing.dlq_max_per_tick * 2);
      }
      out.expired = await this.jobDoor<number>('connector_self_healing',
        Prisma.sql`SELECT outbound_suppression_expire() AS j`).catch(() => 0);
      // Continuous mail<->outbound suppression sync is trigger-driven in
      // the database; this reconcile is the safety net that converges any
      // row written before the triggers existed (either carrier order).
      const synced = await this.jobDoor<Json>('connector_self_healing',
        Prisma.sql`SELECT suppression_sync_reconcile() AS j`).catch(() => ({}) as Json);
      out.suppression_synced = Number(synced.mail_to_outbound ?? 0)
        + Number(synced.outbound_to_mail ?? 0);
      await this.snapshotHealth(healing.health_degraded_threshold);
      await this.runs.finish(run, Number(out.oauth_failed) > 0 ? 'failed' : 'ok',
        Number(out.oauth_refreshed) + Number(out.probed) + Number(out.dlq_requeued),
        Number(out.oauth_failed) > 0 ? `${String(out.oauth_failed)} OAuth refresh(es) failed` : null, out);
      return out;
    } catch (e) {
      await this.runs.finish(run, 'failed', 0,
        e instanceof Error ? e.message.slice(0, 300) : 'self-healing failed', out).catch(() => undefined);
      throw e;
    }
  }

  private async recordHealth(key: string, state: string, detail: Json): Promise<void> {
    await this.jobDoor<Json>('connector_self_healing', Prisma.sql`
      SELECT connector_health_record(${key}::text, ${state}::text,
        ${JSON.stringify(detail)}::jsonb) AS j`).catch(() => undefined);
  }

  /** Per-connector health snapshot from live state (circuit + test + DLQ). */
  private async snapshotHealth(threshold: number): Promise<void> {
    const rows = await this.jobDoor<{ items: { key: string; enabled: boolean; last_test_status: string | null }[] }>(
      'connector_self_healing',
      Prisma.sql`SELECT intfw_connections_job_json(false, 500) AS j`).then((j) => j.items);
    // Same signed connector_self_healing job context as the rows read
    // above (snapshotHealth only runs from the loop pass), instead of the
    // plain client with no verified actor/job context: the whole health
    // snapshot now reads under the one signed job context, in line with
    // the V14 RLS true-closure sweep (202701010201). No RLS policy is
    // loosened for the no-actor path.
    const dead = await this.jobDoor<number>('connector_self_healing',
      Prisma.sql`SELECT count(*)::int AS j FROM outbound_deliveries WHERE status = 'dead'`)
      .then((n) => Number(n ?? 0)).catch(() => 0);
    for (const c of rows) {
      const state = healthState({
        enabled: c.enabled, deadLetters: dead, lastTestStatus: c.last_test_status,
        degradedThreshold: threshold,
      });
      await this.recordHealth(c.key, state, { dead_letters: dead, last_test_status: c.last_test_status });
    }
    await this.recordHealth('outbound', healthState({
      enabled: true, deadLetters: dead, degradedThreshold: threshold,
      lastTestStatus: dead === 0 ? 'ok' : null,
    }), { dead_letters: dead });
  }
}
