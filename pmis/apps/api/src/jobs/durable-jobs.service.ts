import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Client as PgClient } from 'pg';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DbService, type Tx } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { jobEnabled } from './job-gate';

/**
 * The one durable job engine (migration 99995): a PostgreSQL queue claimed
 * with FOR UPDATE SKIP LOCKED, no Redis and no new dependency. Work that
 * must survive a restart and must not run twice is enqueued here instead of
 * a new per-feature queue:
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
 * database computes; exhausted jobs land in the dead letter, audited and
 * alerted, for an admin to requeue. The loop is the job_registry code
 * durable_jobs: switching it off pauses claiming, never enqueue.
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

const DEFAULT_QUEUE = 'default';
const POLL_MS = 1_000;
const LEASE_SECONDS = 60;
const CONCURRENCY = 4;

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

  constructor(
    private readonly db: DbService,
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

  /**
   * Enqueues one job. With `tx`, the insert joins the caller's transaction
   * (and its signed context), so the job commits exactly when the business
   * write does; without it, the enqueue runs in its own signed job
   * transaction. The same idempotency key returns the first row.
   */
  async enqueue(input: DurableJobInput, tx?: Tx): Promise<EnqueuedJob> {
    const sql = Prisma.sql`SELECT durable_job_enqueue(
      ${input.queue ?? DEFAULT_QUEUE}::text, ${input.kind}::text,
      ${JSON.stringify(input.payload ?? {})}::jsonb,
      ${input.idempotencyKey ?? null}::text, ${input.runAt ?? null}::timestamptz,
      ${input.priority ?? 0}::integer, ${input.maxAttempts ?? 5}::integer) AS j`;
    const run = async (t: Tx): Promise<EnqueuedJob> => {
      const rows = await t.$queryRaw<{ j: EnqueuedJob }[]>(sql);
      return rows[0]!.j;
    };
    if (tx) return run(tx);
    return this.db.client.$transaction(async (t) => {
      await applyContext(t, jobContext('durable_jobs'));
      return run(t as Tx);
    });
  }

  /** One worker-door call in its own signed durable_jobs transaction. */
  private async door<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('durable_jobs'));
      return tx.$queryRaw<{ j: T }[]>(sql);
    });
    return rows[0]!.j;
  }

  /** Claims up to `limit` due jobs of the registered kinds, disjoint from every other worker. */
  async claim(queue = DEFAULT_QUEUE, limit = CONCURRENCY, leaseSeconds = LEASE_SECONDS): Promise<ClaimedJob[]> {
    const kinds = this.registeredKinds();
    if (kinds.length === 0) return [];
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('durable_jobs'));
      return tx.$queryRaw<ClaimRow[]>(Prisma.sql`SELECT id::text AS id, queue, kind, payload,
        idempotency_key, attempts, max_attempts, claim_token::text AS claim_token, lease_expires_at
        FROM durable_job_claim(${queue}::text, ${this.workerId}::text,
          ${limit}::integer, ${leaseSeconds}::integer, ${kinds}::text[])`);
    });
    return rows.map((r) => ({
      id: r.id, queue: r.queue, kind: r.kind, payload: r.payload ?? {},
      idempotencyKey: r.idempotency_key, attempts: r.attempts, maxAttempts: r.max_attempts,
      claimToken: r.claim_token, leaseExpiresAt: r.lease_expires_at,
    }));
  }

  heartbeat(job: ClaimedJob, leaseSeconds = LEASE_SECONDS): Promise<boolean> {
    return this.door<boolean>(Prisma.sql`SELECT durable_job_heartbeat(
      ${job.id}::uuid, ${job.claimToken}::uuid, ${leaseSeconds}::integer) AS j`);
  }

  complete(job: ClaimedJob, result?: unknown): Promise<boolean> {
    return this.door<boolean>(Prisma.sql`SELECT durable_job_complete(
      ${job.id}::uuid, ${job.claimToken}::uuid,
      ${result === undefined ? null : JSON.stringify(result)}::jsonb) AS j`);
  }

  fail(job: ClaimedJob, error: unknown): Promise<{ applied: boolean; status?: string; run_at?: string }> {
    const message = error instanceof Error ? error.message : String(error);
    return this.door(Prisma.sql`SELECT durable_job_fail(
      ${job.id}::uuid, ${job.claimToken}::uuid, ${message.slice(0, 2000)}::text,
      ${!(error instanceof NonRetryableJobError)}::boolean) AS j`);
  }

  /** Restart sweep: expired leases back to pending, exhausted ones to the dead letter. */
  recover(): Promise<{ requeued: number; dead: number }> {
    return this.door(Prisma.sql`SELECT durable_job_recover() AS j`);
  }

  stats(): Promise<Array<{ queue: string; status: string; count: number }>> {
    return this.door(Prisma.sql`SELECT durable_job_stats() AS j`);
  }

  /** Admin dead-letter read/requeue, in the admin's own signed context. */
  async deadList(userId: string, limit = 50): Promise<unknown[]> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ip: null, userAgent: null, requestId: null, via: 'manual', userId });
      const rows = await tx.$queryRaw<{ j: unknown[] }[]>(
        Prisma.sql`SELECT durable_job_dead_list(${limit}::integer) AS j`);
      return rows[0]!.j;
    });
  }

  async requeueDead(userId: string, id: string, reason: string): Promise<{ applied: boolean }> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ip: null, userAgent: null, requestId: null, via: 'manual', userId });
      const rows = await tx.$queryRaw<{ j: { applied: boolean } }[]>(
        Prisma.sql`SELECT durable_job_requeue_dead(${id}::uuid, ${reason}::text) AS j`);
      return rows[0]!.j;
    });
  }

  /**
   * One drain pass: recover expired leases, claim a batch, run the handlers
   * concurrently while heartbeating each lease, then complete or fail each
   * job through its fencing token. Returns the pass counts; never throws.
   */
  async processOnce(queue = DEFAULT_QUEUE, concurrency = CONCURRENCY): Promise<{
    claimed: number; succeeded: number; failed: number; dead: number; lost: number;
  }> {
    const out = { claimed: 0, succeeded: 0, failed: 0, dead: 0, lost: 0 };
    try {
      await this.recover();
      if (Date.now() - this.lastPurgeAt > 24 * 3600_000) {
        this.lastPurgeAt = Date.now();
        await this.door(Prisma.sql`SELECT durable_job_purge(30::integer) AS j`).catch(() => undefined);
      }
      const jobs = await this.claim(queue, concurrency);
      out.claimed = jobs.length;
      await Promise.all(jobs.map(async (job) => {
        const handler = this.handlers.get(job.kind);
        if (!handler) { out.lost += 1; return; }
        const beat = setInterval(() => {
          void this.heartbeat(job).catch(() => undefined);
        }, (LEASE_SECONDS * 1000) / 3);
        beat.unref();
        try {
          const result = await handler(job);
          if (await this.complete(job, result)) out.succeeded += 1; else out.lost += 1;
        } catch (e) {
          const marked: { applied: boolean; status?: string } = await this.fail(job, e).catch(() => ({ applied: false }));
          if (!marked.applied) out.lost += 1;
          else if (marked.status === 'dead') out.dead += 1;
          else out.failed += 1;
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
        if (await jobEnabled(this.db, 'durable_jobs')) {
          // Drain until the queue is empty, then wait for the poll/notify.
          let pass = await this.processOnce();
          while (this.running && pass.claimed > 0) pass = await this.processOnce();
        }
      })().catch(() => undefined).finally(() => { this.inFlight = null; });
    };
    this.timer = setInterval(tick, POLL_MS);
    this.timer.unref();
    tick();
    void this.listen(tick);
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
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.listener) await this.listener.end().catch(() => undefined);
    this.listener = undefined;
    // In-flight handlers finish and mark their jobs; anything still running
    // after shutdown is recovered by its lease expiry, never lost.
    if (this.inFlight) await this.inFlight.catch(() => undefined);
  }
}
