import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Client as PgClient } from 'pg';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import type { Tx } from '../db/tx';
import { applyContext, jobContext } from '../common/context';
import { parse } from '../common/zod';
import { sealVaultLocked } from '../trust/trust-seal';
import { currentTrace, outgoingTraceparent, parseTraceparent, withSpan, type TraceParent } from '../common/otel-trace';

/**
 * The one durable job engine (migrations 99981/99982): a PostgreSQL queue
 * claimed with FOR UPDATE SKIP LOCKED, no Redis and no new dependency. Work
 * that must survive a restart and must not run twice is enqueued here
 * instead of a new per-feature queue:
 *
 *   await durable.enqueue({ kind: 'report.render', payload: { id },
 *                           idempotencyKey: `report:${id}` }, tx);
 *
 * Passing the caller's transaction makes the enqueue atomic with the
 * business write; the idempotency key makes a retried enqueue return the
 * first row. Handlers register by kind; every worker process (api role,
 * worker role, replicas) claims disjoint rows, heartbeats its lease while
 * the handler runs, and completes or fails through the fencing token, so a
 * worker that dies or stalls past its lease loses the job to another worker
 * and can never overwrite the outcome. Failures retry with the backoff the
 * database computes from the settings; exhausted jobs land in the dead
 * letter, audited and alerted, for an admin to requeue.
 *
 * Circuit breaker (99982): per (queue, kind), shared in the database.
 * failure_threshold consecutive failures open the circuit and the claim
 * skips that kind without burning an attempt for open_seconds; half-open
 * admits at most half_open_probes concurrent probes, success_threshold
 * probe successes close it, one probe failure re-opens it. Transitions are
 * audited and an open circuit alerts System Admins.
 *
 * Full settings (99982) live in the settings store under jobs.durable and
 * are edited from Logs > Job runs with the monitor, the dead letter and
 * the circuits: automation master switch, concurrency, poll interval,
 * lease, retention, default attempts, retry backoff and the circuit
 * settings. The job_registry loop switch durable_jobs (seeded ON) and the
 * settings master switch both pause claiming, never enqueue. The worker
 * re-reads the settings every tick, so a save takes effect without a
 * restart; a failed settings read falls back to the shipped defaults and
 * never stops the engine.
 */

export interface DurableJobInput {
  queue?: string;
  kind: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
  runAt?: Date;
  priority?: number;
  maxAttempts?: number;
}

export interface EnqueuedJob {
  id: string;
  queue: string;
  kind: string;
  status: string;
  deduplicated: boolean;
}

export interface ClaimedJob {
  id: string;
  /** Item 79: trace context carried from the enqueueing request, if any. */
  trace?: TraceParent | null;
  requestId?: string | null;
  queue: string;
  kind: string;
  payload: Record<string, unknown>;
  idempotencyKey: string | null;
  attempts: number;
  maxAttempts: number;
  claimToken: string;
  leaseExpiresAt: Date;
}

export type DurableJobHandler = (job: ClaimedJob) => Promise<unknown>;

/** Throw from a handler to dead-letter at once instead of retrying. */
export class NonRetryableJobError extends Error {}

interface DurableCircuitSettings {
  enabled: boolean;
  failure_threshold: number;
  open_seconds: number;
  half_open_probes: number;
  success_threshold: number;
  alert: boolean;
}

export interface DurableJobSettings {
  enabled: boolean;
  concurrency: number;
  poll_ms: number;
  lease_seconds: number;
  retention_days: number;
  default_max_attempts: number;
  backoff_base_seconds: number;
  backoff_cap_seconds: number;
  circuit: DurableCircuitSettings;
  version: number;
  loop_on: boolean;
}

/** The shipped defaults: exactly the 99981 compiled-in values. */
const DURABLE_JOB_DEFAULTS: DurableJobSettings = {
  enabled: true, concurrency: 4, poll_ms: 1000, lease_seconds: 60,
  retention_days: 30, default_max_attempts: 5, backoff_base_seconds: 5,
  backoff_cap_seconds: 3600,
  circuit: {
    enabled: true, failure_threshold: 5, open_seconds: 60,
    half_open_probes: 1, success_threshold: 1, alert: true,
  },
  version: 0, loop_on: true,
};

const settingsBody = z.object({
  settings: z.object({
    enabled: z.boolean(),
    concurrency: z.number().int().min(1).max(100),
    poll_ms: z.number().int().min(100).max(60000),
    lease_seconds: z.number().int().min(5).max(3600),
    retention_days: z.number().int().min(1).max(3650),
    default_max_attempts: z.number().int().min(1).max(100),
    backoff_base_seconds: z.number().int().min(1).max(3600),
    backoff_cap_seconds: z.number().int().min(1).max(86400),
    circuit: z.object({
      enabled: z.boolean(),
      failure_threshold: z.number().int().min(1).max(100),
      open_seconds: z.number().int().min(5).max(86400),
      half_open_probes: z.number().int().min(1).max(10),
      success_threshold: z.number().int().min(1).max(10),
      alert: z.boolean(),
    }).strict(),
  }).strict(),
  reason: z.string().trim().min(3).max(500),
  version: z.number().int().min(0).optional(),
}).strict();

const reasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
const resetBody = z.object({
  queue: z.string().regex(/^[a-z][a-z0-9_.-]{0,79}$/),
  kind: z.string().regex(/^[a-z][a-z0-9_.-]{0,119}$/),
  reason: z.string().trim().min(3).max(500),
}).strict();

const DEFAULT_QUEUE = 'default';

type ClaimRow = {
  id: string; queue: string; kind: string; payload: Record<string, unknown>;
  idempotency_key: string | null; attempts: number; max_attempts: number;
  claim_token: string; lease_expires_at: Date;
};

@Injectable()
export class DurableJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DurableJobs');
  private readonly handlers = new Map<string, DurableJobHandler>();
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | undefined;
  private listener: PgClient | undefined;
  private running = false;
  private inFlight: Promise<unknown> | null = null;
  private lastPurgeAt = 0;
  private settings: DurableJobSettings = DURABLE_JOB_DEFAULTS;

  constructor(
    private readonly door: DbCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    // The built-in acceptance kind: proves enqueue -> claim -> complete end
    // to end on a fresh install with no feature code involved.
    this.register('system.noop', async () => ({ ok: true }));
  }

  /** Registers the one handler of a kind. A second registration is a wiring bug, refused loudly. */
  register(kind: string, handler: DurableJobHandler): void {
    if (this.handlers.has(kind)) throw new Error(`durable job handler already registered: ${kind}`);
    this.handlers.set(kind, handler);
  }

  registeredKinds(): string[] {
    return [...this.handlers.keys()];
  }

  /** The settings in force as last read by this process (shipped defaults until the first read). */
  currentSettings(): DurableJobSettings {
    return this.settings;
  }

  /**
   * Re-reads the settings door as the signed durable_jobs job. A failed read
   * keeps the last known settings (the shipped defaults at boot): a settings
   * problem must never silently stop the engine.
   */
  async refreshSettings(): Promise<DurableJobSettings> {
    try {
      const raw = await this.workerDoor<Partial<DurableJobSettings>>(
        Prisma.sql`SELECT durable_job_settings() AS j`);
      this.settings = {
        ...DURABLE_JOB_DEFAULTS, ...raw,
        circuit: { ...DURABLE_JOB_DEFAULTS.circuit, ...(raw.circuit ?? {}) },
      };
    } catch {
      // Keep the last known settings; the next tick retries the read.
    }
    return this.settings;
  }

  /**
   * Enqueues one job. With `tx`, the insert joins the caller's transaction
   * (and its signed context), so the job commits exactly when the business
   * write does; without it, the enqueue runs in its own signed job
   * transaction. The same idempotency key returns the first row. A missing
   * maxAttempts takes the settings default in the database door.
   */
  async enqueue(input: DurableJobInput, tx?: Tx): Promise<EnqueuedJob> {
    // Item 79: the trace context rides in the payload under a reserved key
    // (stripped before the handler sees it), so queue processing resumes
    // the enqueueing request's trace instead of starting a disconnected one.
    const traceparent = outgoingTraceparent();
    const payload = traceparent
      ? { ...(input.payload ?? {}), __trace: { traceparent, request_id: currentTrace()?.requestId ?? null } }
      : (input.payload ?? {});
    const sql = Prisma.sql`SELECT durable_job_enqueue(
      ${input.queue ?? DEFAULT_QUEUE}::text, ${input.kind}::text,
      ${JSON.stringify(payload)}::jsonb,
      ${input.idempotencyKey ?? null}::text, ${input.runAt ?? null}::timestamptz,
      ${input.priority ?? 0}::integer, ${input.maxAttempts ?? null}::integer) AS j`;
    return withSpan(`queue enqueue ${input.kind}`, {
      kind: 'producer', red: `queue enqueue ${input.kind}`,
      attributes: {
        'messaging.system': 'durable_jobs',
        'messaging.destination.name': input.queue ?? DEFAULT_QUEUE,
        'app.job.kind': input.kind,
      },
    }, async (span) => {
      const job = tx
        ? await this.door.jsonOnTx<EnqueuedJob>(tx, sql)
        : await this.workerDoor<EnqueuedJob>(sql);
      span.setAttribute('messaging.message.id', job.id);
      span.setAttribute('app.job_run_id', job.id);
      return job;
    });
  }

  /** One worker-door call in its own signed durable_jobs transaction. */
  private workerDoor<T>(sql: Prisma.Sql): Promise<T> {
    return this.door.jsonInOwnTransaction<T>(
      (tx) => applyContext(tx, jobContext('durable_jobs')), sql);
  }

  /** One admin-door call in the request transaction (the database checks admin.settings edit). */
  private adminDoor<T>(sql: Prisma.Sql): Promise<T> {
    return this.door.json<T>(sql);
  }

  /** Claims up to `limit` due jobs of the registered kinds, disjoint from every other worker. */
  async claim(queue = DEFAULT_QUEUE, limit?: number, leaseSeconds?: number): Promise<ClaimedJob[]> {
    const kinds = this.registeredKinds();
    if (kinds.length === 0) return [];
    const rows = await this.door.rowsInOwnTransaction<ClaimRow>(
      (tx) => applyContext(tx, jobContext('durable_jobs')),
      Prisma.sql`SELECT id::text AS id, queue, kind, payload,
        idempotency_key, attempts, max_attempts, claim_token::text AS claim_token, lease_expires_at
        FROM durable_job_claim(${queue}::text, ${this.workerId}::text,
          ${limit ?? this.settings.concurrency}::integer,
          ${leaseSeconds ?? this.settings.lease_seconds}::integer, ${kinds}::text[])`);
    return rows.map((r) => {
      const raw = (r.payload ?? {}) as Record<string, unknown>;
      const carried = (raw.__trace ?? {}) as { traceparent?: string; request_id?: string | null };
      const { __trace: _carried, ...payload } = raw;
      return {
        id: r.id, queue: r.queue, kind: r.kind, payload,
        idempotencyKey: r.idempotency_key, attempts: r.attempts, maxAttempts: r.max_attempts,
        claimToken: r.claim_token, leaseExpiresAt: r.lease_expires_at,
        trace: parseTraceparent(carried.traceparent), requestId: carried.request_id ?? null,
      };
    });
  }

  heartbeat(job: ClaimedJob, leaseSeconds?: number): Promise<boolean> {
    return this.workerDoor<boolean>(Prisma.sql`SELECT durable_job_heartbeat(
      ${job.id}::uuid, ${job.claimToken}::uuid,
      ${leaseSeconds ?? this.settings.lease_seconds}::integer) AS j`);
  }

  complete(job: ClaimedJob, result?: unknown): Promise<boolean> {
    return this.workerDoor<boolean>(Prisma.sql`SELECT durable_job_complete(
      ${job.id}::uuid, ${job.claimToken}::uuid,
      ${result === undefined ? null : JSON.stringify(result)}::jsonb) AS j`);
  }

  /** ARC-06: pause one claimed job without burning an attempt (9999997
   * durable_job_release): back to pending after the delay with the visible
   * reason in last_error, attempts decremented by the claim's increment. */
  release(job: ClaimedJob, reason: string, delaySeconds = 300): Promise<{ applied: boolean; status?: string }> {
    return this.workerDoor(Prisma.sql`SELECT durable_job_release(
      ${job.id}::uuid, ${job.claimToken}::uuid, ${reason.slice(0, 500)}::text,
      ${delaySeconds}::integer) AS j`);
  }

  fail(job: ClaimedJob, error: unknown): Promise<{ applied: boolean; status?: string; run_at?: string }> {
    const message = error instanceof Error ? error.message : String(error);
    return this.workerDoor(Prisma.sql`SELECT durable_job_fail(
      ${job.id}::uuid, ${job.claimToken}::uuid, ${message.slice(0, 2000)}::text,
      ${!(error instanceof NonRetryableJobError)}::boolean) AS j`);
  }

  /** Restart sweep: expired leases back to pending, exhausted ones to the dead letter. */
  recover(): Promise<{ requeued: number; dead: number }> {
    return this.workerDoor(Prisma.sql`SELECT durable_job_recover() AS j`);
  }

  stats(): Promise<Array<{ queue: string; status: string; count: number }>> {
    return this.workerDoor(Prisma.sql`SELECT durable_job_stats() AS j`);
  }

  /** Admin dead-letter read/requeue, in the admin's own signed context. */
  async deadList(userId: string, limit = 50): Promise<unknown[]> {
    return this.door.jsonInOwnTransaction<unknown[]>(
      (tx) => applyContext(tx, { ip: null, userAgent: null, requestId: null, via: 'manual', userId }),
      Prisma.sql`SELECT durable_job_dead_list(${limit}::integer) AS j`);
  }

  async requeueDead(userId: string, id: string, reason: string): Promise<{ applied: boolean }> {
    return this.door.jsonInOwnTransaction<{ applied: boolean }>(
      (tx) => applyContext(tx, { ip: null, userAgent: null, requestId: null, via: 'manual', userId }),
      Prisma.sql`SELECT durable_job_requeue_dead(${id}::uuid, ${reason}::text) AS j`);
  }

  /** GET /settings/durable-jobs: settings, loop state, counts, circuits and the dead letter. */
  monitor(): Promise<Record<string, unknown>> {
    return this.adminDoor(Prisma.sql`SELECT durable_job_monitor() AS j`);
  }

  /**
   * PUT /settings/durable-jobs/settings: the full settings save (reason,
   * If-Match version, audited) through the one settings engine door
   * (admin_save_setting, decision 520 guardrail 2) — jobs.durable is
   * declared in settings_registry (99982) and never gets a
   * per-key write door. The strict schema above validates every knob range
   * before the call; the engine checks the registry declaration, the
   * admin.settings edit right, the reason and the version, and writes the
   * one audit row. The answer is the settings in force read back in the
   * same transaction, version included.
   */
  async saveSettings(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(settingsBody, raw);
    await this.adminDoor(Prisma.sql`SELECT admin_save_setting(
      'jobs.durable'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text,
      ${b.version ?? null}::integer) AS j,
      pg_notify('durable_jobs', 'settings') AS n`);
    return this.adminDoor(Prisma.sql`SELECT durable_job_settings() AS j`);
  }

  /** POST /settings/durable-jobs/dead/{id}/requeue: audited dead-letter requeue from the screen. */
  requeueDeadFromScreen(id: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(reasonBody, raw);
    return this.adminDoor(Prisma.sql`SELECT durable_job_requeue_dead(
      ${id}::uuid, ${b.reason}::text) AS j`);
  }

  /** POST /settings/durable-jobs/circuits/reset: close and zero one circuit, audited. */
  resetCircuit(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(resetBody, raw);
    return this.adminDoor(Prisma.sql`SELECT durable_job_circuit_reset(
      ${b.queue}::text, ${b.kind}::text, ${b.reason}::text) AS j`);
  }

  /**
   * One drain pass: recover expired leases, claim a batch, run the handlers
   * concurrently while heartbeating each lease, then complete or fail each
   * job through its fencing token. Returns the pass counts; never throws.
   */
  async processOnce(queue = DEFAULT_QUEUE, concurrency?: number): Promise<{
    claimed: number; succeeded: number; failed: number; dead: number; lost: number;
  }> {
    const out = { claimed: 0, succeeded: 0, failed: 0, dead: 0, lost: 0 };
    try {
      await this.recover();
      if (Date.now() - this.lastPurgeAt > 24 * 3600_000) {
        this.lastPurgeAt = Date.now();
        await this.workerDoor(Prisma.sql`SELECT durable_job_purge(
          ${this.settings.retention_days}::integer) AS j`).catch(() => undefined);
      }
      const jobs = await this.claim(queue, concurrency ?? this.settings.concurrency);
      out.claimed = jobs.length;
      await Promise.all(jobs.map(async (job) => {
        const handler = this.handlers.get(job.kind);
        if (!handler) { out.lost += 1; return; }
        const beat = setInterval(() => {
          void this.heartbeat(job).catch(() => undefined);
        }, (this.settings.lease_seconds * 1000) / 3);
        beat.unref();
        try {
          const result = await handler(job);
          if (await this.complete(job, result)) out.succeeded += 1; else out.lost += 1;
        } catch (e) {
          // ARC-06: a locked seal vault pauses the job with a visible reason
          // instead of using up attempts until an admin unlocks it.
          const msg = e instanceof Error ? e.message : String(e);
          if (sealVaultLocked() && /seal vault is locked|unlock it in Settings/i.test(msg)) {
            const rel = await this.release(job, 'seal vault locked: paused until an admin unlocks it in Settings > Security > Trust').catch(() => ({ applied: false }));
            if (!rel.applied) out.lost += 1; else out.failed += 1;
            return;
          }
          const marked: { applied: boolean; status?: string } = await this.fail(job, e).catch(() => ({ applied: false }));
          if (!marked.applied) out.lost += 1;
          else if (marked.status === 'dead') out.dead += 1;
          else out.failed += 1;
          // Item 79: resume the enqueueing trace; the span links the job
          // (and, when it dead-letters, the dead-letter item, same id).
          await withSpan(`queue process ${job.kind}`, {
            kind: 'consumer', remoteParent: job.trace ?? null,
            requestId: job.requestId ?? null, jobRunId: job.id,
            red: `queue process ${job.kind}`,
            links: [{ kind: 'job_run', id: job.id }],
            attributes: {
              'messaging.system': 'durable_jobs',
              'messaging.destination.name': job.queue,
              'messaging.message.id': job.id,
              'app.job.kind': job.kind,
              'app.job.attempt': job.attempts,
            },
          }, async (span) => {
            try {
              const result = await handler(job);
              if (await this.complete(job, result)) out.succeeded += 1; else out.lost += 1;
            } catch (e) {
              const marked: { applied: boolean; status?: string } = await this.fail(job, e).catch(() => ({ applied: false }));
              if (!marked.applied) out.lost += 1;
              else if (marked.status === 'dead') {
                out.dead += 1;
                span.setAttribute('app.dlq_item_id', job.id);
              } else out.failed += 1;
              throw e;
            }
          });
        } catch {
          // The outcome is already recorded above (complete/fail/dead);
          // the rethrow only marks the span as an error.
        } finally {
          clearInterval(beat);
        }
      }));
    } catch (e) {
      this.log.warn(`durable job pass failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`);
    }
    return out;
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.running = true;
    const tick = (): void => {
      if (!this.running || this.inFlight) return;
      this.inFlight = (async () => {
        const cfg = await this.refreshSettings();
        if (cfg.enabled && cfg.loop_on) {
          // Drain until the queue is empty, then wait for the poll/notify.
          let pass = await this.processOnce();
          while (this.running && pass.claimed > 0) pass = await this.processOnce();
        }
      })().catch(() => undefined).finally(() => {
        this.inFlight = null;
        this.schedule(tick);
      });
    };
    this.schedule(tick);
    tick();
    void this.listen(tick);
  }

  /** The poll timer follows the settings poll_ms in force. */
  private schedule(tick: () => void): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(tick, this.settings.poll_ms);
    this.timer.unref();
  }

  /** LISTEN/NOTIFY wake-up; polling stays the fallback if this connection drops. */
  private async listen(tick: () => void): Promise<void> {
    try {
      const client = new PgClient({ connectionString: this.config.databaseUrl });
      this.listener = client;
      client.on('notification', () => tick());
      client.on('error', () => { this.listener = undefined; });
      await client.connect();
      await client.query('LISTEN durable_jobs');
    } catch {
      this.listener = undefined;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.listener) await this.listener.end().catch(() => undefined);
    this.listener = undefined;
    // In-flight handlers finish and mark their jobs; anything still running
    // after shutdown is recovered by its lease expiry, never lost.
    if (this.inFlight) await this.inFlight.catch(() => undefined);
  }
}
