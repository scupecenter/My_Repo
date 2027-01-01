import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { AppConfig } from '../config/config';
import type { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import type { DbDoorService } from './db-door';
import { unifiedScheduler } from '../jobs/unified-scheduler';

/**
 * One owner for the interval job services (jscpd wave 3): start on
 * bootstrap only when jobs are enabled, and on destroy unregister and
 * wait for the in-flight run. Each service keeps its tick body,
 * interval and logger name.
 *
 * Engines batch 3/3: the timer itself now belongs to the Unified Job
 * Scheduler (jobs/unified-scheduler.ts) — one wheel for every loop
 * instead of one setInterval per service. The registry code defaults
 * to the logger name slug; a service may pass its job-gate code so the
 * wheel, job_schedule_state and the Settings switch agree.
 */
export abstract class TickingJobService implements OnApplicationBootstrap, OnModuleDestroy {
  protected readonly log: Logger;
  protected busy: Promise<unknown> | null = null;
  private readonly code: string;

  protected constructor(
    protected readonly db: DbService,
    protected readonly dbDoor: DbDoorService,
    loggerName: string,
    protected readonly config: AppConfig,
    private readonly intervalMs: number,
    code?: string,
    private readonly alwaysRun = false,
  ) {
    this.log = new Logger(loggerName);
    this.code = code ?? loggerName.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('_');
  }

  protected abstract tick(): unknown;

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled && !this.alwaysRun) return;
    // alwaysRun loops are per-instance (heartbeat/cache poll): they ride
    // the one wheel but tick directly, never through the job_claim lease
    // that would let one replica suppress another instance's heartbeat.
    unifiedScheduler.register(this.code, this.intervalMs, () =>
      this.alwaysRun ? this.tick() : this.runClaimed());
  }

  /** Claim the job_schedule_state lease (9999993) so replicated workers
   *  never tick one code twice; record the outcome for backoff/reporting.
   *  A failed claim (lease held, or failure backoff) skips this tick. */
  private async runClaimed(): Promise<void> {
    const leaseSeconds = Math.max(30, Math.ceil(this.intervalMs / 1000) * 2);
    const claimed = await this.dbDoor.clientRows<{ ok: boolean }>(Prisma.sql`
      SELECT job_claim(${this.code}, ${leaseSeconds}, ${Math.max(10, Math.round(this.intervalMs / 1000))}) AS ok`);
    if (!claimed[0]?.ok) return;
    try {
      await this.tick();
      await this.dbDoor.clientRows(Prisma.sql`SELECT job_complete(${this.code}, 'ok')`);
    } catch (e) {
      await this.dbDoor.clientRows(Prisma.sql`
        SELECT job_complete(${this.code}, 'failed', ${e instanceof Error ? e.message : 'failed'})`);
      throw e;
    }
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister(this.code);
    if (this.busy) await this.busy.catch((err: unknown) => this.log.warn(`job ${this.code} failed during shutdown: ${err instanceof Error ? err.name : 'unknown'}`));
  }
}
