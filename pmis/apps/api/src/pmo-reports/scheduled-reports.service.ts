import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { APP_CONFIG, AppConfig } from '../config/config';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { JobRunsService } from '../jobs/job-runs.service';
import { AccessService } from '../access/access.service';
import { gated } from '../jobs/job-gate';

const itemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
  spec: z.object({
    report_key: z.literal('portfolio').optional(),
    metrics: z.array(z.string().max(60)).max(20).optional(),
    regions: z.array(z.number().int().min(1).max(99)).max(1).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    recipients: z.array(z.string().uuid()).max(20).optional(),
  }).strict().default({}),
  enabled: z.boolean().optional(),
  unattended: z.boolean().optional(),
}).strict();

interface ScheduleSpec { report_key?: 'portfolio'; metrics?: string[]; regions?: number[]; from?: string; to?: string; recipients?: string[] }
interface ScheduleRow { id: string; name: string; spec: ScheduleSpec; due: boolean; next_due_at: string; enabled: boolean; unattended?: boolean }
interface UnattendedRow { id: string; owner_id: string; name: string; spec: ScheduleSpec; next_due_at: string }
interface RunRow { created?: boolean; id: string; schedule_id: string | null; owner_id: string; report_key: string; scope: Record<string, unknown>; status: string; result: Record<string, unknown> | null; error: string | null; idempotency_key: string; started_at: string; finished_at: string | null }
const UNATTENDED_EVERY_MS = 60 * 60 * 1000;

/**
 * Scheduled PMO reports (contract 0.15.9649, migration 9649). No job runs as a person: when the owner opens the schedules,
 * each due schedule of the owner runs in that same request through the same run path (the owner's own session, grants and
 * region rules are checked again by it). Once an hour the unattended pass runs the schedules their owners marked
 * unattended, while the pmo.reports switch is on, each in a transaction as its owner. A run is recorded idempotently by
 * its schedule and due instant, so a second run of the same due instant replays the same row. The run stores the computed
 * snapshot; no mail is sent and no file is written here — delivery is the separate export item.
 */
@Injectable()
export class ScheduledReportsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ScheduledReports');
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<number> | null = null;

  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly jobRuns: JobRunsService, private readonly access: AccessService) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void gated(this.db, 'pmo_report_schedules', async () => { await this.runUnattended(); await this.purgeRuns(); }), UNATTENDED_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list(): Promise<{ items: unknown[] }> {
    return this.one(Prisma.sql`SELECT pmo_report_schedules_json() AS r`);
  }

  async save(raw: unknown): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('dashboard', 'view');
    await this.requireScheduled();
    const b = parse(itemSchema, raw);
    return this.one(Prisma.sql`SELECT pmo_report_schedule_save(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async remove(id: string): Promise<{ items: unknown[] }> {
    const u = parse(z.string().uuid(), id);
    return this.one(Prisma.sql`SELECT pmo_report_schedule_delete(${u}::uuid) AS r`);
  }

  async runs(): Promise<{ items: unknown[] }> {
    return this.one(Prisma.sql`SELECT pmo_report_runs_json() AS r`);
  }

  async run(id: string): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), id);
    return this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_report_run_get(${u}::uuid) AS r`);
  }

  /** Runs one of the caller's own schedules now, as the owner, and records the run. */
  async runNow(auth: AuthContext, id: string): Promise<RunRow> {
    await this.access.requireRegions('dashboard', 'view');
    await this.requireScheduled();
    const u = parse(z.string().uuid(), id);
    const item = ((await this.list()).items as ScheduleRow[]).find((i) => i.id === u);
    if (!item) throw problems.notFound('Schedule');
    // a manual run is its own instant: keying it by the next due instant would replay the same run on every press
    const { run, fresh } = await this.runOne(auth.user.id, item, new Date());
    if (fresh) await this.notifyRun(auth.user.id, item, run);
    await this.markQuiet(item.id, run.id, run.status === 'failed' ? (run.error ?? 'failed') : null);
    return run;
  }

  /** Starts the due schedules of the caller. Never throws: a failure is recorded on the schedule. */
  async runDue(auth: AuthContext): Promise<void> {
    try {
      await this.access.requireRegions('dashboard', 'view');
      await this.requireScheduled();
    } catch { return; }
    let items: ScheduleRow[];
    try { items = ((await this.list()).items as ScheduleRow[]).filter((i) => i.due); } catch { return; }
    if (!items.length) return;
    for (const s of items) {
      try {
        const { run, fresh } = await this.runOne(auth.user.id, s, new Date(s.next_due_at));
        if (fresh) await this.notifyRun(auth.user.id, s, run);
        await this.markQuiet(s.id, run.id, run.status === 'failed' ? (run.error ?? 'failed') : null);
      } catch (e) {
        await this.markQuiet(s.id, null, e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed');
      }
    }
  }

  /**
   * The unattended run, every hour from the API job. For each due schedule that its owner marked unattended (and only while the system switch is ON) it opens
   * a transaction as the owner with via = job and no session: the grants and region rules of the owner are derived live by the database, exactly as for the
   * owner's own request, and the run path is the same one. A failure is recorded on the schedule and the schedule moves to its next due day. The idempotency
   * key (schedule and due instant) keeps a second run, or a run beside the owner opening the schedules, from running it twice. Returns the number started.
   * Never throws.
   */
  runUnattended(): Promise<number> {
    if (this.inflight) return this.inflight;
    const p = this.unattendedStep().catch((e) => { this.log.warn(`unattended reports: ${e instanceof Error ? e.message : String(e)}`); return 0; }).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async unattendedStep(): Promise<number> {
    const run = await this.jobRuns.start('pmo_report_schedules');
    try {
      const started = await this.unattendedPass();
      await this.jobRuns.finish(run, 'ok', started, null);
      return started;
    } catch (e) {
      await this.jobRuns.finish(run, 'failed', null, e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed');
      throw e;
    }
  }

  private async unattendedPass(): Promise<number> {
    const due = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('pmo_report_schedules'));
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('sham.pmo_report_schedules')) AS ok`;
      if (!lock[0]?.ok) return [] as UnattendedRow[];
      return (await tx.$queryRaw<{ r: UnattendedRow[] }[]>`SELECT pmo_report_schedules_due_unattended() AS r`)[0]?.r ?? [];
    }, { maxWait: 10_000, timeout: 30_000 });
    let started = 0;
    for (const s of due) {
      try {
        const ok = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, { ...jobContext('pmo_report_schedules'), userId: s.owner_id });
          return this.db.runIn(tx, async () => {
            const item: ScheduleRow = { id: s.id, name: s.name, spec: s.spec, due: true, next_due_at: s.next_due_at, enabled: true, unattended: true };
            const { run, fresh } = await this.runOne(s.owner_id, item, new Date(s.next_due_at));
            if (fresh) await this.notifyRun(s.owner_id, item, run);
            await this.markQuiet(s.id, run.id, run.status === 'failed' ? (run.error ?? 'failed') : null);
            return true;
          });
        }, { maxWait: 10_000, timeout: 60_000 });
        if (ok) started += 1;
      } catch (e) {
        this.log.warn(`unattended report ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return started;
  }

  /** One run of one schedule for one due instant, as the owner. A replay of the same due instant returns the row that is already there. */
  private async runOne(ownerId: string, item: ScheduleRow, due: Date): Promise<{ run: RunRow; fresh: boolean }> {
    const key = `sched-${item.id}-${due.toISOString()}`;
    const region = item.spec?.regions?.[0] ?? null;
    const asOf = item.spec?.to ?? new Date().toISOString().slice(0, 10);
    const scope = { report_key: 'portfolio', regions: item.spec?.regions ?? null, metrics: item.spec?.metrics ?? [], from: item.spec?.from ?? null, to: item.spec?.to ?? null, recipients: item.spec?.recipients ?? [], as_of: asOf };
    const recorded = await this.one<RunRow>(
      Prisma.sql`SELECT pmo_report_run_record(${item.id}::uuid, ${ownerId}::uuid, 'portfolio'::text, ${JSON.stringify(scope)}::jsonb, ${key}::text) AS r`,
    );
    const { created, ...run } = recorded;
    // Only the creator computes, finishes and notifies. A concurrent replay of
    // the same due instant returns the existing row untouched, even while it
    // is still running, instead of recomputing and colliding on finish.
    if (!created || run.status !== 'running') return { run, fresh: false };
    try {
      const result = await this.compute(item, region, asOf);
      const done = await this.one<RunRow>(
        Prisma.sql`SELECT pmo_report_run_finish(${run.id}::uuid, 'succeeded'::text, ${JSON.stringify(result)}::jsonb, NULL) AS r`,
      );
      return { run: done, fresh: true };
    } catch (e) {
      const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
      const done = await this.one<RunRow>(
        Prisma.sql`SELECT pmo_report_run_finish(${run.id}::uuid, 'failed'::text, NULL, ${String(msg).slice(0, 1000)}::text) AS r`,
      );
      return { run: done, fresh: true };
    }
  }

  /** The snapshot of a run: the portfolio aggregation for the schedule's region and as-of, and every metric it names. */
  private async compute(item: ScheduleRow, region: number | null, asOf: string): Promise<Record<string, unknown>> {
    const portfolio = await this.one<Record<string, unknown>>(
      Prisma.sql`SELECT pmo_reports_portfolio_json(${region}::int, ${asOf}::date) AS r`,
    );
    const metrics: Record<string, unknown>[] = [];
    for (const k of item.spec?.metrics ?? []) {
      metrics.push(await this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_metric_value_unified(${k}::text, ${region}::int, ${asOf}::date) AS r`));
    }
    // default_window_days (Settings) is the report period when the schedule
    // names no from/to of its own; the window used is recorded with the run.
    let windowDays = 30;
    try {
      const cfg = await this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_reports_state() AS r`);
      if (typeof cfg.default_window_days === 'number') windowDays = cfg.default_window_days;
    } catch { /* the seeded default stands */ }
    const to = item.spec?.to ?? asOf;
    const fromDate = new Date(`${to}T00:00:00Z`);
    fromDate.setUTCDate(fromDate.getUTCDate() - (windowDays - 1));
    const from = item.spec?.from ?? fromDate.toISOString().slice(0, 10);
    const window = { from, to, days: windowDays, source: item.spec?.from || item.spec?.to ? 'schedule' : 'default_window_days' };
    return { portfolio, metrics, window };
  }

  /** Retention: delete runs older than run_retention_days (job-only door). Never throws. */
  async purgeRuns(): Promise<void> {
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('pmo_report_schedules'));
        await tx.$queryRaw`SELECT pmo_report_runs_purge() AS n`;
      });
    } catch (e) { this.log.warn(`report run purge: ${e instanceof Error ? e.message : String(e)}`); }
  }

  /** Central notification (notify pipeline governs channels/policy): owner + recipients on run/failure per Settings. Never throws. */
  private async notifyRun(ownerId: string, item: ScheduleRow, run: RunRow): Promise<void> {
    try {
      const cfg = (await this.one<Record<string, unknown>>(Prisma.sql`SELECT pmo_reports_state() AS r`)) as { notify_on_run?: boolean; notify_on_failure?: boolean };
      const failed = run.status === 'failed';
      if (failed ? cfg.notify_on_failure === false : cfg.notify_on_run !== true) return;
      const recipients = [...new Set([ownerId, ...(item.spec?.recipients ?? [])])];
      await this.db.tx.$queryRaw(Prisma.sql`SELECT notify('pmo_report_run', 'pmo_report_run', ${run.id}::uuid, ${recipients}::uuid[], ${failed ? 'Scheduled PMO report failed' : 'Scheduled PMO report ready'}::text, ${item.name}::text, NULL) AS n`);
    } catch (e) { this.log.warn(`report notify: ${e instanceof Error ? e.message : String(e)}`); }
  }

  private async markQuiet(id: string, runId: string | null, error: string | null): Promise<void> {
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT pmo_report_schedule_mark(${id}::uuid, ${runId}::uuid, ${error}::text)`);
    } catch (e) {
      this.log.warn(`report schedule mark ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The enabled + scheduled_enabled switches, enforced by the database door.
   * The door returns void, so it runs through $executeRaw: a $queryRaw over a
   * void column cannot be deserialized and would answer 500. */
  private async requireScheduled(): Promise<void> {
    await this.db.tx.$executeRaw`SAVEPOINT pmo_report_sched_call`;
    try {
      await this.db.tx.$executeRaw`SELECT pmo_reports_require('scheduled_enabled')`;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmo_report_sched_call`;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmo_report_sched_call`;
      throw p;
    }
  }

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT pmo_report_sched_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT pmo_report_sched_call`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT pmo_report_sched_call`;
      throw p;
    }
  }
}
