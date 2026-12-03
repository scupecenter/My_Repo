import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { StorageJobsService } from '../documents/storage-jobs.service';
import { JobsService } from '../jobs/jobs.service';
import { IntegrityService } from '../logs/integrity.service';
import { applyJobHours, JOB_HOUR_DEFAULTS, RUN_NOW_CODES, type RunNowCode } from './job-hours';
import { JOB_LATE_DEFAULTS, type JobLateState } from './job-late';
import { jobHoursPutSchema, jobLatePutSchema, runNowSchema } from './schedules.schema';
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

interface LateJson {
  daily: number;
  notification_policy: number;
  storage_purge: number;
  malware_rescan: number;
  integrity: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface LateRow {
  code: string;
  state: JobLateState;
  late_after_hours: number;
  hours_since_ok: number | null;
  last_ok_at: string | null;
  last_run_at: string | null;
  last_outcome: string | null;
}

const REFRESH_MS = 30_000;

/**
 * Settings review item 3 (contract 0.15.2772): Settings > Data > Schedules. The hour of the four nightly jobs (setting `jobs.hours`) and a run-now door for the jobs the scheduler runs.
 * The settings doors need admin.settings. Intervals stay in the code; the on/off switches stay in job_registry (Logs > Job runs). A run-now writes the audit row first, then runs the
 * same function the timer calls, so it is one job_runs row like any other run.
 */
@Injectable()
export class SchedulesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Schedules');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly jobs: JobsService,
    private readonly storage: StorageJobsService,
    private readonly integrity: IntegrityService,
  ) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the effective hours outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: HoursJson }[]>`SELECT job_hours_json() AS j`;
      if (rows[0]) applyJobHours(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.log.warn(`could not read the job hours, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: HoursJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return { ...c, updated_by, defaults: { ...JOB_HOUR_DEFAULTS }, run_now: [...RUN_NOW_CODES], enabled: this.jobs.enabled };
  }

  /** GET /settings/schedules */
  async get(_auth: AuthContext) {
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

  private async lateDto(c: LateJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const st = await this.db.tx.$queryRaw<{ r: LateRow[] }[]>`SELECT job_late_status() AS r`;
    return { ...c, updated_by, defaults: { ...JOB_LATE_DEFAULTS }, status: st[0]?.r ?? [] };
  }

  /** GET /settings/schedules/late-after: the limits and, for each job, whether its last good run is older than the limit (Settings review item 26). */
  async getLate(_auth: AuthContext) {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: LateJson }[]>`SELECT job_late_after_json() AS j`;
    return this.lateDto(r[0]!.j);
  }

  /** PUT /settings/schedules/late-after: all five limits, a reason and If-Match; one audit row. */
  async putLate(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...hours } = parse(jobLatePutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: LateJson }[]>(Prisma.sql`
      SELECT admin_save_job_late_after(${JSON.stringify(hours)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return this.lateDto(r[0]!.j);
  }
}
