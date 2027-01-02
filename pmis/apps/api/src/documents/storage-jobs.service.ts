import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/config';
import { JobRunsService } from '../jobs/job-runs.service';
import { DbService } from '../db/db.service';
import { gated } from '../jobs/job-gate';
import { JOB_TIME_ZONE, nextRunAt } from '../jobs/jobs.service';
import { jobHour, onJobHoursChange, type JobHourKey } from '../common/job-hours';
import { checkSignatureUpdate, purgeExpiredExports, rescanPending, retroScan } from './storage-maintenance';
import { StorageService } from './storage.service';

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
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.schedule('storage_purge', () => this.purgeExports());
    this.schedule('malware_rescan', () => this.rescan());
    // Item 1: every minute, a requested retro scan (scan just enabled) runs, and clamd's signature
    // version is checked at the admin-set interval; a change rescans every stored object.
    const poll = setInterval(() => { void gated(this.db, 'malware_rescan', () => this.pollScan()).catch((e: unknown) => this.log.warn(`malware scan poll failed: ${e instanceof Error ? e.message : 'error'}`)); }, 60_000);
    poll.unref();
    this.timers.set('malware_scan_poll', poll as unknown as NodeJS.Timeout);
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

  private lastSignatureCheck = 0;

  /** One poll: retro scan when requested; signature-version check when its interval has passed. */
  async pollScan(now = Date.now()): Promise<void> {
    const meta = this.storage.meta;
    if (meta.retroScanRequested && (await meta.retroScanRequested())) {
      const r = await retroScan(meta, this.storage.store);
      if (r.still_pending === 0 && r.failed === 0) await meta.clearRetroScanRequest?.();
      this.log.log(`retro scan: ${r.done} clean, ${r.infected} infected, ${r.still_pending} still waiting`);
    }
    const s = await this.storage.store.settings();
    if (s.enabled && now - this.lastSignatureCheck >= Math.max(1, s.signatureCheckMinutes) * 60_000) {
      this.lastSignatureCheck = now;
      const r = await checkSignatureUpdate(meta, this.storage.store);
      if (r.changed) this.log.log(`clamd signatures changed to ${r.version}: ${r.marked} marked due, rescanned ${r.rescanned}, infected ${r.infected}`);
    }
  }

  /**
   * Scan now (item 1, POST /settings/security-options/rescan): a System Admin drains the queue at once.
   * Files not scanned with the current signature version are marked due first (even when the version was
   * already seen, so unstamped files catch up), then pending/unscanned/due files are rescanned in batches.
   */
  async scanNow(): Promise<{ done: number; infected: number; still_pending: number; failed: number; signature_version: string | null; signature_changed: boolean; marked: number }> {
    const meta = this.storage.meta;
    const version = await this.storage.store.scannerVersion(true);
    const seen = meta.signatureVersion ? await meta.signatureVersion() : null;
    const marked = version && meta.markSignatureRescan ? await meta.markSignatureRescan(version) : 0;
    const id = await this.runs.start('malware_rescan');
    try {
      const r = await retroScan(meta, this.storage.store);
      if (version && r.failed === 0) await meta.setSignatureVersion?.(version);
      await meta.clearRetroScanRequest?.();
      await this.runs.finish(id, r.failed > 0 ? 'failed' : 'ok', r.done + r.infected,
        r.failed > 0 ? `${r.failed} file(s) could not be rescanned` : null,
        { reason: 'manual', clean: r.done, infected: r.infected, still_pending: r.still_pending, failed: r.failed, marked, signature_version: version });
      return { done: r.done, infected: r.infected, still_pending: r.still_pending, failed: r.failed,
        signature_version: version, signature_changed: version !== null && seen !== null && seen !== version, marked };
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(id, 'failed', null, message);
      throw e;
    }
  }

  /** Rescans the queue (pending, unscanned retro scan, signature-due). Infected ones are quarantined and raise a malware_upload alert. */
  async rescan(): Promise<{ done: number; infected: number; still_pending: number }> {
    if (!(await this.storage.store.settings()).enabled) {
      const id = await this.runs.start('malware_rescan');
      await this.runs.finish(id, 'skipped', null, null, { reason: 'the virus scan is off in Settings' });
      return { done: 0, infected: 0, still_pending: 0 };
    }
    const id = await this.runs.start('malware_rescan');
    try {
      const r = await retroScan(this.storage.meta, this.storage.store);
      await this.runs.finish(id, r.failed > 0 ? 'failed' : 'ok', r.done + r.infected, r.failed > 0 ? `${r.failed} file(s) could not be rescanned` : null,
        { clean: r.done, infected: r.infected, still_pending: r.still_pending, failed: r.failed });
      return { done: r.done, infected: r.infected, still_pending: r.still_pending };
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(id, 'failed', null, message);
      throw e;
    }
  }
}
