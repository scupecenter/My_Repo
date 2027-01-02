import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { RefreshingSettingService } from '../platform/refreshing-setting.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { StorageJobsService } from '../documents/storage-jobs.service';
import { JobsService } from '../jobs/jobs.service';
import { IntegrityService } from '../logs/integrity.service';
import { applyJobHours, JOB_HOUR_DEFAULTS, resetJobHours, RUN_NOW_CODES, type RunNowCode } from '../common/job-hours';
import { jobHoursPutSchema, runNowSchema } from './schedules.schema';

interface HoursJson {
  daily: number;
  storage_purge: number;
  malware_rescan: number;
  integrity: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Settings review item 3 (contract 0.15.2772): Settings > Data > Schedules. The hour of the four nightly jobs (setting `jobs.hours`) and a run-now door for the jobs the scheduler runs.
 * The settings doors need admin.settings. Intervals stay in the code; the on/off switches stay in job_registry (Logs > Job runs). A run-now writes the audit row first, then runs the
 * same function the timer calls, so it is one job_runs row like any other run.
 */
@Injectable()
export class SchedulesService extends RefreshingSettingService {
  constructor(
    db: DbService,
    private readonly access: AccessService,
    private readonly jobs: JobsService,
    private readonly storage: StorageJobsService,
    private readonly integrity: IntegrityService,
  ) {
    super(db, 'Schedules');
  }

  /** Reads the effective hours outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: HoursJson }[]>`SELECT job_hours_json() AS j`;
      if (rows[0]) applyJobHours(rows[0].j as unknown as Record<string, unknown>);
      else resetJobHours(); // setting row gone: back to defaults, timers re-set via listeners
    } catch (e) {
      this.warnKeep(e, 'the job hours');
    }
  }

  private async dto(c: HoursJson) {
    const updated_by = await this.updatedBy(c.updated_by);
    return { ...c, updated_by, defaults: { ...JOB_HOUR_DEFAULTS }, run_now: [...RUN_NOW_CODES], enabled: this.jobs.enabled };
  }

  /** GET /settings/schedules */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: HoursJson }[]>`SELECT job_hours_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/schedules */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...hours } = parse(jobHoursPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: HoursJson }[]>(Prisma.sql`
      SELECT admin_save_job_hours(${JSON.stringify(hours)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }

  /** POST /settings/schedules/run-now: audits, then starts the job without waiting for it. The run itself is a job_runs row (Logs > Job runs). */
  async runNow(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const { code, reason } = parse(runNowSchema, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_audit_job_run_now(${code}::text, ${reason}::text)`);
    this.start(code);
    return { job: code, started: true };
  }

  private start(code: RunNowCode): void {
    const run: Promise<unknown> =
      code === 'daily' ? this.jobs.runOnce()
      : code === 'notification_policy' ? this.jobs.runPolicyTick()
      : code === 'storage_purge' ? this.storage.purgeExports()
      : code === 'malware_rescan' ? this.storage.rescan()
      : this.integrity.nightly();
    void run.catch((e: unknown) => this.log.warn(`run-now ${code} failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`));
  }
}
