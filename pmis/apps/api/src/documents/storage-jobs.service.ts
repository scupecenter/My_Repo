import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/config';
import { JobRunsService } from '../jobs/job-runs.service';
import { DbService } from '../db/db.service';
import { DbCallService } from '../db/db-call.service';
import { gated } from '../jobs/job-gate';
import { JOB_TIME_ZONE, nextRunAt } from '../jobs/jobs.service';
import { jobHour, onJobHoursChange, type JobHourKey } from '../common/job-hours';
import { purgeExpiredExports, rescanPending } from './storage-maintenance';
import { StorageService } from './storage.service';
import { ScanConnectorsService } from './scan-connectors.service';

/**
 * The nightly storage jobs (owner answer Q134): `storage_purge` deletes the stored objects of zip exports past expires_at (03:00 Africa/Tripoli),
 * `malware_rescan` scans the files stored while clamd was down (04:00). Each run is a job_runs row. Runs only when JOBS_ENABLED is on.
 */
@Injectable()
export class StorageJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('StorageJobs');
  private timers = new Map<string, NodeJS.Timeout>();
  private offHours: (() => void) | undefined;
  private stopped = false;

  constructor(
    private readonly storage: StorageService,
    private readonly runs: JobRunsService,
    private readonly db: DbService,
    private readonly call: DbCallService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.schedule('storage_purge', () => this.purgeExports());
    this.schedule('malware_rescan', () => this.rescan());
    this.offHours = onJobHoursChange(() => {          // 2772: an admin changed an hour
      this.schedule('storage_purge', () => this.purgeExports());
      this.schedule('malware_rescan', () => this.rescan());
    });
  }

  onModuleDestroy(): void {
    this.stopped = true;
    this.offHours?.();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private schedule(name: Extract<JobHourKey, 'storage_purge' | 'malware_rescan'>, fn: () => Promise<unknown>): void {
    const old = this.timers.get(name);
    if (old) clearTimeout(old);
    const at = nextRunAt(new Date(), JOB_TIME_ZONE, jobHour(name));
    const t = setTimeout(() => {
      void gated(this.db, name, fn).catch((e: unknown) => this.log.warn(`${name} failed: ${e instanceof Error ? e.message : 'error'}`)).finally(() => {
        if (!this.stopped) this.schedule(name, fn);
      });
    }, Math.max(1000, at.getTime() - Date.now()));
    t.unref();
    this.timers.set(name, t);
  }

  /** Deletes the stored objects of expired zip exports. Returns the number purged. */
  async purgeExports(): Promise<{ purged: number; failed: number }> {
    const id = await this.runs.start('storage_purge');
    try {
      const r = await purgeExpiredExports(this.storage.meta, this.storage.store);
      // ARC-06 step 4: key rewrap rides this existing nightly pass through
      // storage_meta_rotation_batch (rewrapBatch), bounded per night, so
      // envelopes under vault1/old env keys move to the active master key
      // with no new queue and no human step. A locked vault simply leaves
      // those rows for the next night (failed count, never data loss).
      let rewrapped = 0; let rewrapFailed = 0;
      for (let i = 0; i < 20; i++) {
        const batch = await this.storage.store.rewrapBatch(500).catch(() => ({ rewrapped: 0, failed: 0 }));
        rewrapped += batch.rewrapped; rewrapFailed += batch.failed;
        if (batch.rewrapped === 0) break;
      }
      await this.runs.finish(id, r.failed > 0 ? 'failed' : 'ok', r.done, r.failed > 0 ? `${r.failed} export(s) could not be purged` : null, { purged: r.done, failed: r.failed, rewrapped, rewrap_failed: rewrapFailed });
      return { purged: r.done, failed: r.failed };
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(id, 'failed', null, message);
      throw e;
    }
  }

  /** Rescans the files flagged pending_rescan. Infected ones are quarantined and raise a malware_upload alert. */
  async rescan(): Promise<{ done: number; infected: number; still_pending: number }> {
    if (!this.storage.store.scanning) {
      const id = await this.runs.start('malware_rescan');
      await this.runs.finish(id, 'skipped', null, null, { reason: 'scan connectors are off in Settings' });
      return { done: 0, infected: 0, still_pending: 0 };
    }
    const id = await this.runs.start('malware_rescan');
    try {
      const r = await rescanPending(this.storage.meta, this.storage.store);
      // Packages 30/58: due scan deliveries (VirusTotal/ICAP retry ledger)
      // are retried in the same nightly pass; dead letters go to the outbox.
      const deliveries = await new ScanConnectorsService(
        this.call, null as never, this.storage, this.config,
      ).retryDeliveriesSystem().catch(() => ({ claimed: 0, delivered: 0, failed: 0 })) as
        { claimed: number; delivered: number; failed: number };
      await this.runs.finish(id, r.failed > 0 ? 'failed' : 'ok', r.done + r.infected, r.failed > 0 ? `${r.failed} file(s) could not be rescanned` : null,
        { clean: r.done, infected: r.infected, still_pending: r.still_pending, failed: r.failed,
          deliveries_claimed: deliveries.claimed, deliveries_delivered: deliveries.delivered,
          deliveries_failed: deliveries.failed });
      return { done: r.done, infected: r.infected, still_pending: r.still_pending };
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(id, 'failed', null, message);
      throw e;
    }
  }
}
