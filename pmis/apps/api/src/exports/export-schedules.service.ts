import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { APP_CONFIG, AppConfig } from '../config/config';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { MasterExportService } from './master-export.service';
import { JobRunsService } from '../logs/job-runs.service';
import { gated } from '../jobs/job-gate';

const itemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  cadence: z.enum(['daily', 'weekly', 'monthly', 'hourly_working']), // C1-7 (10284): every working hour
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
  // 0659: `view` is one register or Master view, the same body as POST /exports/master (checked again when the schedule starts)
  spec: z.object({
    parts: z.array(z.string().max(60)).max(40).optional(),
    regions: z.array(z.number().int().min(1).max(99)).min(1).max(7).optional(),
    view: z.object({ source: z.string().max(60), filters: z.record(z.string(), z.unknown()), columns: z.array(z.string().max(80)).min(1).max(400), sort: z.string().max(100).optional() }).strict().optional(),
    // dashboard item 7: the executive weekly pack (xlsx or pdf); the schedule sends the same body as POST /exports/master
    pack: z.literal('weekly').optional(),
    format: z.enum(['xlsx', 'pdf']).optional(),
  }).strict().default({}),
  enabled: z.boolean().optional(),
  mail: z.boolean().optional(),
  unattended: z.boolean().optional(),
}).strict();

const workingHoursSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  start_time: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  end_time: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  timezone: z.string().trim().min(1).max(80),
  holidays: z.array(z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/)).max(366),
  reason: z.string().trim().min(3).max(1000),
}).strict();

interface ScheduleSpec { parts?: string[]; regions?: number[]; view?: unknown; pack?: 'weekly'; format?: 'xlsx' | 'pdf' }
interface ScheduleRow { id: string; name: string; spec: ScheduleSpec; due: boolean; next_due_at: string; enabled: boolean; mail?: boolean }
interface UnattendedRow { id: string; owner_id: string; name: string; spec: ScheduleSpec; mail: boolean; next_due_at: string }
const UNATTENDED_EVERY_MS = 60 * 60 * 1000;
const bodyOf = (spec: ScheduleSpec): Record<string, unknown> => ({ ...(spec.parts?.length ? { parts: spec.parts } : {}), ...(spec.regions ? { regions: spec.regions } : {}), ...(spec.pack ? { pack: spec.pack, ...(spec.format ? { format: spec.format } : {}) } : {}), ...(spec.view ? { view: spec.view } : {}) });

/**
 * Scheduled recurring Master export (contract 0.15.99, migration 0251). No job runs as a person: when the owner opens Exports, each due schedule of the
 * owner starts in that same request through the normal start path (the owner's own session, grants and region rules are checked again by it). A schedule
 * that cannot start records its error and moves to the next due day. The idempotency key is the schedule and its due instant, so a second open does not
 * start it twice.
 */
@Injectable()
export class ExportSchedulesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ExportSchedules');
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<number> | null = null;

  constructor(private readonly db: DbService, private readonly exports: MasterExportService, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly runs: JobRunsService) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void gated(this.db, 'export_schedules', () => this.runUnattended()), UNATTENDED_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** GET /exports/unattended: the system switch (0659). Read by every signed-in user (the schedule dialog shows it); changed by a System Admin. */
  async unattendedSwitch(): Promise<Record<string, unknown> & { version: number }> {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>(Prisma.sql`SELECT export_unattended_json() AS j`);
    return r[0]!.j;
  }

  /** PUT /exports/unattended: the database checks the System Admin right, the reason and the version, and audits the change. */
  async setUnattendedSwitch(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown> & { version: number }> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    await this.db.tx.$executeRaw`SAVEPOINT export_unattended_set`;
    try {
      const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> & { version: number } }[]>(Prisma.sql`SELECT admin_set_export_unattended(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_unattended_set`;
      return r[0]!.j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_unattended_set`;
      throw p;
    }
  }

  /** GET /exports/working-hours: the working hours the every-working-hour cadence runs in. */
  async workingHours(): Promise<Record<string, unknown>> {
    return this.oneJson(Prisma.sql`SELECT org_working_hours_json() AS j`);
  }

  /** PUT /exports/working-hours: the System Admin sets the working hours (reason, If-Match, audited). */
  async setWorkingHours(ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    const b = parse(workingHoursSchema, raw);
    return this.oneJson(Prisma.sql`SELECT admin_set_org_working_hours(${b.days}::integer[], ${b.start_time}::text, ${b.end_time}::text, ${b.timezone}::text, ${b.holidays}::text[], ${b.reason}::text, ${version}::int) AS j`);
  }

  /** POST /exports/schedules/preview: the next runs of one schedule draft (default 5, at most 10). */
  async previewRuns(raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(z.object({ item: itemSchema, after: z.string().datetime({ offset: true }).optional(), n: z.number().int().min(1).max(10).optional() }).strict(), raw);
    return this.oneJson(Prisma.sql`SELECT export_schedule_next_runs(${JSON.stringify(b.item)}::jsonb, ${b.after ?? null}::timestamptz, ${b.n ?? 5}::int) AS j`);
  }

  private async oneJson(sql: Prisma.Sql): Promise<Record<string, unknown>> {
    await this.db.tx.$executeRaw`SAVEPOINT export_wh_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_wh_call`;
      return (rows[0] as { j: Record<string, unknown> }).j;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_wh_call`;
      throw p;
    }
  }

  async list(): Promise<{ items: unknown[] }> {
    return this.one(Prisma.sql`SELECT export_schedules_json() AS r`);
  }

  async save(raw: unknown): Promise<{ items: unknown[] }> {
    const b = parse(itemSchema, raw);
    return this.one(Prisma.sql`SELECT export_schedule_save(${JSON.stringify(b)}::jsonb) AS r`);
  }

  async remove(id: string): Promise<{ items: unknown[] }> {
    const u = parse(z.string().uuid(), id);
    return this.one(Prisma.sql`SELECT export_schedule_delete(${u}::uuid) AS r`);
  }

  /** Starts the due schedules of the caller. Never throws: a failure is recorded on the schedule. */
  async runDue(auth: AuthContext, onStarted: (go: () => void) => void): Promise<void> {
    let items: ScheduleRow[];
    try { items = ((await this.list()).items as ScheduleRow[]).filter((i) => i.due); } catch { return; }
    if (!items.length) return;
    // The lock key `disable_export` (Settings > Security > Lock keys) stops scheduled exports too: nothing is started and the schedules stay due.
    try {
      const lock = await this.db.tx.$queryRaw<{ on: boolean }[]>(Prisma.sql`SELECT security_lock_active('disable_export') AS "on"`);
      if (lock[0]?.on) return;
    } catch { return; }
    for (const s of items) {
      const body = bodyOf(s.spec);
      await this.db.tx.$executeRaw`SAVEPOINT export_sched`;
      try {
        const r = await this.exports.start(auth, body, `sched-${s.id}-${new Date(s.next_due_at).toISOString()}`, onStarted, s.mail ? { name: s.name } : undefined);
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched`;
        await this.db.tx.$executeRaw(Prisma.sql`SELECT export_schedule_mark(${s.id}::uuid, ${String(r.id)}::uuid, NULL)`);
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_sched`;
        const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string; code?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
        await this.db.tx.$executeRaw(Prisma.sql`SELECT export_schedule_mark(${s.id}::uuid, NULL, ${String(msg).slice(0, 300)}::text)`);
      }
    }
  }

  /**
   * The unattended run (0659), every hour from the API job. For each due schedule that its owner marked unattended (and only while the system switch is ON) it opens
   * a transaction as the owner with via = job and no session: the grants and region rules of the owner are derived live by the database, exactly as for the
   * owner's own request, and the start path is the same one. The lock `disable_export` stops it. A failure is recorded on the schedule (export_schedule_mark)
   * and the schedule moves to its next due day. The idempotency key (schedule and due instant) keeps a second run, or a run beside the owner opening Exports,
   * from starting it twice. Returns the number started. Never throws.
   */
  runUnattended(): Promise<number> {
    if (this.inflight) return this.inflight;
    const p = this.unattendedStep().catch((e) => { this.log.warn(`unattended exports: ${e instanceof Error ? e.message : String(e)}`); return 0; }).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async unattendedStep(): Promise<number> {
    // Report2 A2: one job_runs row per hourly pass, including a pass with nothing due.
    const run = await this.runs.start('export_schedules');
    try {
      const started = await this.unattendedPass();
      await this.runs.finish(run, 'ok', started, null);
      return started;
    } catch (e) {
      await this.runs.finish(run, 'failed', null, e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed');
      throw e;
    }
  }

  private async unattendedPass(): Promise<number> {
    const due = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('export_schedules'));
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('sham.export_schedules')) AS ok`;
      if (!lock[0]?.ok) return [] as UnattendedRow[];
      return (await tx.$queryRaw<{ r: UnattendedRow[] }[]>`SELECT export_schedules_due_unattended() AS r`)[0]?.r ?? [];
    }, { maxWait: 10_000, timeout: 30_000 });
    let started = 0;
    for (const s of due) {
      const gos: (() => void)[] = [];
      try {
        const ok = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, { ...jobContext('export_schedules'), userId: s.owner_id });
          return this.db.runIn(tx, async () => {
            const lock = await this.db.tx.$queryRaw<{ on: boolean }[]>(Prisma.sql`SELECT security_lock_active('disable_export') AS "on"`);
            if (lock[0]?.on) return false;
            // no session: the worker and the start path read only the user id of the actor
            const auth = { user: { id: s.owner_id } } as unknown as AuthContext;
            await this.db.tx.$executeRaw`SAVEPOINT export_sched`;
            try {
              const r = await this.exports.start(auth, bodyOf(s.spec), `sched-${s.id}-${new Date(s.next_due_at).toISOString()}`, (go) => { gos.push(go); }, s.mail ? { name: s.name } : undefined);
              await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched`;
              await this.db.tx.$executeRaw(Prisma.sql`SELECT export_schedule_mark(${s.id}::uuid, ${String(r.id)}::uuid, NULL)`);
            } catch (e) {
              await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_sched`;
              const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
              await this.db.tx.$executeRaw(Prisma.sql`SELECT export_schedule_mark(${s.id}::uuid, NULL, ${String(msg).slice(0, 300)}::text)`);
              gos.length = 0;
            }
            return true;
          });
        }, { maxWait: 10_000, timeout: 60_000 });
        if (ok) { for (const go of gos) go(); started += gos.length; }
      } catch (e) {
        this.log.warn(`unattended export ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return started;
  }

  private async one(sql: Prisma.Sql): Promise<{ items: unknown[] }> {
    await this.db.tx.$executeRaw`SAVEPOINT export_sched_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: { items: unknown[] } }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched_call`;
      return (rows[0] as { r: { items: unknown[] } }).r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_sched_call`;
      throw p;
    }
  }
}
