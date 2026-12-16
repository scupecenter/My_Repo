import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { joinSchema } from './report-join';
import { layoutShape } from './report-layout';
import { ReportsService } from './reports.service';

const itemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  report_key: z.string().min(1).max(60),
  params: z.object({
    region_id: z.number().int().min(1).max(99).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    company_id: z.string().uuid().optional(),
    group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
    /** Sort the rows by one column of the report (0.15.1742). */
    sort_by: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).optional(),
    sort_dir: z.enum(['asc', 'desc']).optional(),
    join: joinSchema.optional(),
    ...layoutShape,
  }).strict().default({}),
  recipients: z.array(z.string().uuid()).min(1).max(20),
  /** 8404: saved company contacts that also get a text notice (only while Settings > Data > Reports > company contacts is ON; the schedule can be saved while it is OFF). */
  contact_ids: z.array(z.string().uuid()).max(20).default([]),
  note: z.string().max(500).optional(),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
  enabled: z.boolean().optional(),
  alert: z.object({ metric: z.string().min(1).max(40), op: z.enum(['gt', 'gte', 'lt', 'lte']), value: z.number().finite().min(-1e12).max(1e12) }).strict().nullable().optional(),
}).strict();
export type ReportAlert = { metric: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number };
/** The alert condition on a run: the metric is `count` (rows) or the total of a number column. A metric the report does not have never fires. */
export function alertValue(run: { totals: { count: number; sums: Record<string, number> } }, a: ReportAlert): number | null {
  const v = a.metric === 'count' ? run.totals.count : run.totals.sums[a.metric];
  return typeof v === 'number' ? v : null;
}
export function alertHit(v: number | null, a: ReportAlert): boolean {
  if (v === null) return false;
  return a.op === 'gt' ? v > a.value : a.op === 'gte' ? v >= a.value : a.op === 'lt' ? v < a.value : v <= a.value;
}

interface DueRow { id: string; owner_id: string; name: string; report_key: string; params: Record<string, unknown>; recipients: string[]; contact_ids?: string[]; note: string | null; alert?: ReportAlert | null; next_due_at: string }
const EVERY_MS = 60 * 60 * 1000;

/**
 * Report schedules (Report Center step 4b, migration 8402). The hourly job runs each due schedule as its owner (via = job, no session), through the same send path as a
 * click on "Send by email": the owner's grants and region rules are derived live, the lock `disable_export` stops it, and the run lands in the delivery log with a
 * snapshot. Runs only while the system switch export.unattended (0659) is ON. A failure is recorded on the schedule, which moves to its next due day.
 */
@Injectable()
export class ReportSchedulesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ReportSchedules');
  private timer: NodeJS.Timeout | undefined;
  private inflight: Promise<number> | null = null;

  constructor(private readonly db: DbService, private readonly reports: ReportsService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.runUnattended(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async list() {
    const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT report_schedule_list() AS r`);
    return rows[0]!.r;
  }

  async save(raw: unknown) {
    const b = parse(itemSchema, raw);
    if (!(await this.reports.defOf(b.report_key))) throw problems.notFound();
    try {
      const { alert, ...item } = b;
      const rows = await this.db.tx.$queryRaw<{ r: { id: string } }[]>(Prisma.sql`SELECT report_schedule_save(${JSON.stringify(item)}::jsonb) AS r`);
      const saved = rows[0]!.r;
      const out = await this.db.tx.$queryRaw<{ r: unknown }[]>(Prisma.sql`SELECT report_schedule_alert_set(${saved.id}::uuid, ${JSON.stringify(alert ?? null)}::jsonb) AS r`);
      return out[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async remove(id: string): Promise<void> {
    if (!z.string().uuid().safeParse(id).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_remove(${id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  runUnattended(): Promise<number> {
    if (this.inflight) return this.inflight;
    const p = this.step().catch((e) => { this.log.warn(`report schedules: ${e instanceof Error ? e.message : String(e)}`); return 0; }).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async step(): Promise<number> {
    const due = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('report_schedules'));
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('pmis.report_schedules')) AS ok`;
      if (!lock[0]?.ok) return [] as DueRow[];
      return (await tx.$queryRaw<{ r: DueRow[] }[]>`SELECT report_schedules_due_unattended() AS r`)[0]?.r ?? [];
    }, { maxWait: 10_000, timeout: 30_000 });
    let ran = 0;
    for (const s of due) {
      try {
        const ok = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, { ...jobContext('report_schedules'), userId: s.owner_id });
          return this.db.runIn(tx, async () => {
            const lock = await this.db.tx.$queryRaw<{ on: boolean }[]>(Prisma.sql`SELECT security_lock_active('disable_export') AS "on"`);
            if (lock[0]?.on) return false;
            // no session: the registers read the user id and the admin flag of the actor, so the flag is read for the owner (never taken as true)
            const adm = await this.db.tx.$queryRaw<{ a: boolean }[]>(Prisma.sql`SELECT app_user_is_system_admin(${s.owner_id}::uuid) AS a`);
            const auth = { user: { id: s.owner_id }, state: { isAdmin: adm[0]?.a === true, hasAssignment: true, mustChange: false, pending: false, guest: null } } as unknown as AuthContext;
            await this.db.tx.$executeRaw`SAVEPOINT report_sched`;
            try {
              if (s.alert) {
                const run = await this.reports.run(auth, s.report_key, s.params);
                const v = alertValue(run, s.alert);
                const hit = alertHit(v, s.alert);
                await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_alert_result(${s.id}::uuid, ${hit}::boolean, ${v}::numeric)`);
                if (!hit) {
                  await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_sched`;
                  await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_mark(${s.id}::uuid, NULL, NULL)`);
                  return true;
                }
              }
              const r = await this.reports.send(auth, s.report_key, { ...s.params, recipients: s.recipients, ...(s.note ? { note: s.note } : {}) });
              await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_sched`;
              // 8404: the contacts of the schedule get their notice only while the switch is ON; while OFF the run records that they were skipped, and the users still got theirs
              let contactNote: string | null = null;
              if (s.contact_ids?.length) {
                await this.db.tx.$executeRaw`SAVEPOINT report_sched_contacts`;
                try {
                  await this.reports.sendToContacts(auth, s.report_key, { ...s.params, contact_ids: s.contact_ids, ...(s.note ? { note: s.note } : {}) });
                  await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_sched_contacts`;
                } catch (e) {
                  await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_sched_contacts`;
                  const m = e instanceof ProblemException ? ((e.getResponse() as { detail?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
                  contactNote = `Company contacts skipped: ${String(m)}`.slice(0, 300);
                }
              }
              await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_mark(${s.id}::uuid, ${r.id}::uuid, ${contactNote}::text)`);
            } catch (e) {
              await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_sched`;
              const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
              await this.db.tx.$executeRaw(Prisma.sql`SELECT report_schedule_mark(${s.id}::uuid, NULL, ${String(msg).slice(0, 300)}::text)`);
            }
            return true;
          });
        }, { maxWait: 10_000, timeout: 120_000 });
        if (ok) ran++;
      } catch (e) {
        this.log.warn(`report schedule ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return ran;
  }
}
