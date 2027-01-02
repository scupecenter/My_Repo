import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { randomUUID } from 'node:crypto';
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
import { MasterExportService, type ExportNotify } from './master-export.service';

const recipientSchema = z.union([
  z.object({ kind: z.literal('email'), address: z.string().trim().toLowerCase().max(254) }).strict(),
  z.object({ kind: z.literal('push'), user_id: z.string().uuid() }).strict(),
]);
const deliverySchema = z.object({
  emails: z.array(z.string().trim().toLowerCase().max(254)).max(100).optional(),
  user_ids: z.array(z.string().uuid()).max(100).optional(),
  push: z.boolean().optional(),
  // DIRECT-ACT-46 (9994): one unified recipient list, enable switch and format.
  recipients: z.array(recipientSchema).max(500).optional(),
  enabled: z.boolean().optional(),
  format: z.enum(['xlsx', 'pdf', 'csv']).optional(),
}).strict();

interface Delivery { emails: string[]; user_ids: string[]; push: boolean; enabled?: boolean; format?: string }
type DeliveryRecipient = z.infer<typeof recipientSchema>;
type Deliveries = Record<string, Delivery>;
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import {
  CALENDAR_DEFAULTS, buildCalendar, calendarSettingsSchema, nextDue, scheduleItemHead, subscriptionSchema,
  type CalendarItem, type CalendarSettings,
} from './report-calendar.rules';

const itemSchema = z.object({
  ...scheduleItemHead,
  // 0659: `view` is one register or Master view, the same body as POST /exports/master (checked again when the schedule starts)
  spec: z.object({
    parts: z.array(z.string().max(60)).max(40).optional(),
    regions: z.array(z.number().int().min(1).max(99)).min(1).max(7).optional(),
    view: z.object({ source: z.string().max(60), filters: z.record(z.string(), z.unknown()), columns: z.array(z.string().max(80)).min(1).max(400), sort: z.string().max(100).optional() }).strict().optional(),
    // dashboard item 7: the executive weekly pack (xlsx or pdf); the schedule sends the same body as POST /exports/master
    pack: z.literal('weekly').optional(),
    format: z.enum(['xlsx', 'pdf', 'csv']).optional(),
  }).strict().default({}),
  enabled: z.boolean().optional(),
  mail: z.boolean().optional(),
  unattended: z.boolean().optional(),
  // R1-3 (0896): the send hour (00:00-23:00 Libya time, default 08:00), the recipients (active users holding read
  // grants on the report, at most 20), the schedule kind (a register view or one of the scheduled PMO packs), the
  // soft-delete flag, and the alert slot (evaluated after a run; the general engine alternative is 0900).
  send_time: z.number().int().min(0).max(23).optional(),
  recipients: z.array(z.string().uuid()).max(20).optional(),
  kind: z.enum(['report', 'pmo_portfolio_pack', 'pmo_gate_pack', 'pmo_benefits_pack']).optional(),
  deleted: z.boolean().optional(),
  alert: z.object({
    metric: z.string().max(40),
    op: z.enum(['gt', 'gte', 'lt', 'lte']),
    value: z.number(),
    pending_minutes: z.number().int().min(0).max(1440).optional(),
    cooldown_hours: z.number().int().min(1).max(720).optional(),
    channels: z.enum(['in_app', 'mail', 'both']).optional(),
  }).strict().optional(),
}).strict();

interface ScheduleSpec { parts?: string[]; regions?: number[]; view?: unknown; pack?: 'weekly'; format?: 'xlsx' | 'pdf' | 'csv' }
type ExportFormat = 'xlsx' | 'pdf' | 'csv';
/** The saved delivery format (DIRECT-ACT-46) when delivery is on; it drives generation, not only storage. */
const deliveryFormatOf = (d: Delivery | undefined): ExportFormat | undefined =>
  d && d.enabled !== false && (d.format === 'xlsx' || d.format === 'pdf' || d.format === 'csv') ? d.format : undefined;
interface ScheduleRow { id: string; name: string; spec: ScheduleSpec; due: boolean; next_due_at: string; enabled: boolean; mail?: boolean; kind?: string; recipients?: string[]; deleted?: boolean; send_time?: number; retries?: number; last_error?: string | null }
interface UnattendedRow { id: string; owner_id: string; name: string; spec: ScheduleSpec; mail: boolean; next_due_at: string; kind?: string; recipients?: string[]; retries?: number }
const UNATTENDED_EVERY_MS = 60 * 60 * 1000;
/** The start body of a schedule: the delivery format, when set, overrides the spec format for pack and Master alike. */
const bodyOf = (spec: ScheduleSpec, deliveryFormat?: ExportFormat): Record<string, unknown> => {
  const format = deliveryFormat ?? spec.format;
  return { ...(spec.parts?.length ? { parts: spec.parts } : {}), ...(spec.regions ? { regions: spec.regions } : {}), ...(spec.pack ? { pack: spec.pack } : {}), ...(format ? { format } : {}), ...(spec.view ? { view: spec.view } : {}) };
};

/**
 * Scheduled recurring Master export (contract 0.15.99, migration 0251). No job runs as a person: when the owner opens Exports, each due schedule of the
 * owner starts in that same request through the normal start path (the owner's own session, grants and region rules are checked again by it). A schedule
 * that cannot start records its error and moves to the next due day. The idempotency key is the schedule and its due instant, so a second open does not
 * start it twice.
 */
@Injectable()
export class ExportSchedulesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ExportSchedules');
  private inflight: Promise<number> | null = null;

  constructor(private readonly db: DbService, private readonly exports: MasterExportService, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly runs: JobRunsService) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('export_schedules', UNATTENDED_EVERY_MS, () => gated(this.db, 'export_schedules', () => this.runUnattended()));
  }

  onModuleDestroy(): void {
    unifiedScheduler.unregister('export_schedules');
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

  /** PUT /exports/schedules/:id/delivery: unified recipients + enable/format (DIRECT-ACT-46, 9994); legacy emails/user_ids still accepted and unified. Own schedules only. */
  async saveDelivery(auth: AuthContext, scheduleId: string, raw: unknown): Promise<Record<string, unknown>> {
    void auth;
    const u = parse(z.string().uuid(), scheduleId);
    const b = parse(deliverySchema, raw);
    const recipients: DeliveryRecipient[] = b.recipients ?? [
      ...(b.emails ?? []).map((address) => ({ kind: 'email' as const, address })),
      ...(b.user_ids ?? []).map((user_id) => ({ kind: 'push' as const, user_id })),
    ];
    const push = b.push ?? recipients.some((r) => r.kind === 'push');
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT export_schedule_delivery_save2(${u}::uuid, ${JSON.stringify(recipients)}::jsonb, ${b.enabled ?? true}::boolean, ${b.format ?? 'xlsx'}::text, ${push}::boolean) AS j`);
    return r[0]!.j;
  }

  /** GET /exports/schedules/:id/delivery (9994 unified shape, legacy fields kept). */
  async getDelivery(auth: AuthContext, scheduleId: string): Promise<Record<string, unknown>> {
    void auth;
    const u = parse(z.string().uuid(), scheduleId);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT export_schedule_delivery_json2(${u}::uuid) AS j`);
    return r[0]!.j;
  }

  /** DELETE /exports/schedules/:id/delivery (9994): clear delivery settings only; schedule and log stay. Idempotent. */
  async deleteDelivery(scheduleId: string): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), scheduleId);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT export_schedule_delivery_delete(${u}::uuid) AS j`);
    return r[0]!.j;
  }

  /** GET /exports/schedules/:id/delivery/log (9994): per-recipient results, masked, newest first. */
  async deliveryLog(scheduleId: string, q: Record<string, unknown>): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), scheduleId);
    const status = typeof q.status === 'string' && ['queued', 'sent', 'failed', 'skipped'].includes(q.status) ? q.status : null;
    const channel = typeof q.channel === 'string' && ['email', 'push'].includes(q.channel) ? q.channel : null;
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
    const offset = Math.max(0, Number(q.offset) || 0);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT export_schedule_delivery_log_json(${u}::uuid, ${status}::text, ${channel}::text, ${limit}::int, ${offset}::int) AS j`);
    return r[0]!.j;
  }

  /** GET /exports/schedules/:id/delivery/candidates?q= (9994): scoped push-user search, id + name only. */
  async deliveryCandidates(scheduleId: string, q: string | undefined): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), scheduleId);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT export_schedule_delivery_candidates(${u}::uuid, ${q ?? ''}::text) AS j`);
    return r[0]!.j;
  }

  private async recordDeliveryLog(scheduleId: string, runId: string | null, trigger: 'scheduled' | 'test',
    channel: 'email' | 'push', kind: 'email' | 'push', value: string,
    status: 'queued' | 'sent' | 'failed' | 'skipped', reason: string | null, detail: string | null): Promise<Record<string, unknown> | null> {
    try {
      const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
        SELECT export_schedule_delivery_log_record(${scheduleId}::uuid, ${runId}::uuid, ${trigger}::text, ${channel}::text,
          ${kind}::text, ${value}::text, ${status}::text, ${reason}::text, ${detail}::text) AS j`);
      return r[0]!.j;
    } catch { return null; }
  }

  /** POST /exports/schedules/:id/delivery/test-send (9994): the real delivery path now, trigger=test, per-recipient results + log rows; the schedule itself is not moved. */
  async testDelivery(auth: AuthContext, scheduleId: string, raw: unknown, onStarted: (go: () => void) => void): Promise<Record<string, unknown>> {
    const u = parse(z.string().uuid(), scheduleId);
    const b = parse(z.object({ idempotency_key: z.string().trim().min(1).max(120).optional() }).strict(), raw ?? {});
    const items = (await this.list()).items as ScheduleRow[];
    const s = items.find((i) => i.id === u);
    if (!s) throw new ProblemException(404, 'not_found', { detail: 'Schedule not found.' });
    const d = await this.getDelivery(auth, u) as unknown as Delivery & { recipients: DeliveryRecipient[] };
    const recipients = d.recipients ?? [];
    if (d.enabled === false || recipients.length === 0) {
      const results = [];
      for (const r of recipients) {
        const row = await this.recordDeliveryLog(u, null, 'test', r.kind === 'push' ? 'push' : 'email', r.kind,
          r.kind === 'email' ? r.address : r.user_id, 'skipped', 'delivery_not_enabled', 'Delivery is off or has no recipients.');
        if (row) results.push(row);
      }
      return { job_id: null, trigger: 'test', results, status: 'skipped', reason_code: 'delivery_not_enabled' };
    }
    const notify: ExportNotify = { name: `Test: ${s.name}`, scheduleId: s.id, trigger: 'test', mail: false,
      emails: d.emails ?? [], user_ids: d.user_ids ?? [], push: d.push === true };
    const key = b.idempotency_key ?? `test-delivery-${u}-${randomUUID()}`;
    const started = await this.exports.start(auth, bodyOf(s.spec, deliveryFormatOf(d)), key, onStarted, notify);
    const jobId = started?.id ? String(started.id) : null;
    const results = [];
    for (const r of recipients) {
      const row = await this.recordDeliveryLog(u, jobId, 'test', r.kind === 'push' && d.push ? 'push' : 'email', r.kind,
        r.kind === 'email' ? r.address : r.user_id, 'queued', null, null);
      if (row) results.push(row);
    }
    return { job_id: jobId, trigger: 'test', results };
  }

  /** The delivery lists of the caller, keyed by schedule id. Empty when the caller has none; never throws. */
  private async deliveries(): Promise<Deliveries> {
    try {
      const r = await this.db.tx.$queryRaw<{ j: Deliveries }[]>(Prisma.sql`SELECT export_schedule_deliveries_json() AS j`);
      return r[0]?.j ?? {};
    } catch {
      return {};
    }
  }

  /** The notify of a due schedule: the owner mail when `mail` is on, plus the delivery list when one is set. */
  private notifyFor(s: { id: string; name: string; mail?: boolean }, all: Deliveries): ExportNotify | undefined {
    const d = all[s.id]?.enabled === false ? undefined : all[s.id];
    if (!s.mail && !d) return { name: s.name, scheduleId: s.id, mail: false };
    return { name: s.name, scheduleId: s.id, trigger: 'scheduled', mail: s.mail === true, emails: d?.emails ?? [], user_ids: d?.user_ids ?? [], push: d?.push ?? false };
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

  /** POST /exports/schedules/test-send (m-18): start the draft schedule's export now, without saving or marking it. */
  async testSend(auth: AuthContext, raw: unknown, onStarted: (go: () => void) => void): Promise<{ job_id: string | null }> {
    const b = parse(itemSchema.omit({ id: true }), raw);
    if (b.recipients?.length) await this.checkRecipients(b.recipients);
    const r = await this.exports.start(auth, bodyOf(b.spec), `test-${Date.now()}-${randomUUID().slice(0, 8)}`, onStarted, b.mail ? { name: `Test: ${b.name}` } : undefined);
    return { job_id: r?.id ? String(r.id) : null };
  }

  /** POST /exports/schedules/:id/transfer (m-24): move a schedule to a new owner. */
  async transfer(id: string, raw: unknown): Promise<{ items: unknown[] }> {
    const u = parse(z.string().uuid(), id);
    const b = parse(z.object({ new_owner_id: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one(Prisma.sql`SELECT export_schedule_transfer(${u}::uuid, ${b.new_owner_id}::uuid, ${b.reason}::text) AS r`);
  }

  /** The recipients of a draft (test send): every one active and holding read grants on the report. */
  private async checkRecipients(recipients: string[]): Promise<void> {
    const rows = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM unnest(${recipients}::uuid[]) r(id)
      JOIN public.users u ON u.id = r.id AND u.status = 'active' AND u.deleted_at IS NULL
      WHERE public.app_has_permission(r.id, 'reports', 'view'::"PermissionAction")`);
    if ((rows[0]?.n ?? 0) !== recipients.length) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/recipients', code: 'invalid', message: 'Recipients are active users holding read grants on the report.' }] });
    }
  }

  /** A PMO pack runs only when its backing content has landed; otherwise the schedule stays due and is retried. */
  private async packReady(kind: string | undefined): Promise<boolean> {
    if (!kind || kind === 'report') return true;
    try {
      const r = await this.db.tx.$queryRaw<{ r: { ready: boolean } }[]>(Prisma.sql`SELECT report_pmo_pack_ready(${kind}::text) AS r`);
      return r[0]?.r?.ready === true;
    } catch { return false; }
  }

  /** Drop the recipients who lost their read grants (m-15, at every run). Never throws. */
  private async pruneRecipients(id: string): Promise<void> {
    try { await this.db.tx.$executeRaw(Prisma.sql`SELECT export_schedule_prune_recipients(${id}::uuid)`); } catch { /* the schedule stays due; the next run tries again */ }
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
    const all = await this.deliveries();
    for (const s of items) {
      // A PMO pack whose backing content has not landed stays due and is retried; nothing half-built starts.
      if (!(await this.packReady(s.kind))) continue;
      // m-15: the recipients are re-checked at every run; whoever lost the grant is dropped and the drop is logged.
      await this.pruneRecipients(s.id);
      const body = bodyOf(s.spec, deliveryFormatOf(all[s.id]));
      // A retry is a new attempt, not the same start: its own idempotency key, so a failed first attempt never stands in for it.
      const key = `sched-${s.id}-${new Date(s.next_due_at).toISOString()}${s.retries ? '-retry' : ''}`;
      await this.db.tx.$executeRaw`SAVEPOINT export_sched`;
      try {
        const r = await this.exports.start(auth, body, key, onStarted, this.notifyFor(s, all));
        await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched`;
        await this.markAttempt(s.id, String(r.id), null, false);
      } catch (e) {
        await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_sched`;
        const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string; code?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
        // m-16: a first failure keeps the schedule due for one retry; the second failure advances it and notifies the owner.
        await this.markAttempt(s.id, null, String(msg).slice(0, 300), true);
      }
    }
  }

  /** Record an attempt without ever throwing (runDue never throws). */
  private async markAttempt(id: string, job: string | null, error: string | null, retry: boolean): Promise<void> {
    try {
      const sql = job === null
        ? (error === null
          ? Prisma.sql`SELECT export_schedule_mark_attempt(${id}::uuid, NULL, NULL, ${retry}::boolean)`
          : Prisma.sql`SELECT export_schedule_mark_attempt(${id}::uuid, NULL, ${error}::text, ${retry}::boolean)`)
        : (error === null
          ? Prisma.sql`SELECT export_schedule_mark_attempt(${id}::uuid, ${job}::uuid, NULL, ${retry}::boolean)`
          : Prisma.sql`SELECT export_schedule_mark_attempt(${id}::uuid, ${job}::uuid, ${error}::text, ${retry}::boolean)`);
      await this.db.tx.$executeRaw(sql);
    } catch { /* the schedule stays as it was; the next run tries again */ }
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
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workspace.export_schedules')) AS ok`;
      if (!lock[0]?.ok) return [] as UnattendedRow[];
      // m-24 auto-stop: pause the schedules of owners who are no longer active before the pass (job context, no actor).
      await tx.$executeRaw`SAVEPOINT export_autopause`;
      try {
        await tx.$executeRaw(Prisma.sql`SELECT export_schedule_autopause_inactive()`);
        await tx.$executeRaw`RELEASE SAVEPOINT export_autopause`;
      } catch { await tx.$executeRaw`ROLLBACK TO SAVEPOINT export_autopause`; }
      // 8424 missed-run alerts: overdue schedules notify their owner once per
      // due instant (idempotent in the database; never blocks the pass).
      await tx.$executeRaw`SAVEPOINT export_missed_alerts`;
      try {
        await tx.$executeRaw(Prisma.sql`SELECT report_calendar_missed_alerts()`);
        await tx.$executeRaw`RELEASE SAVEPOINT export_missed_alerts`;
      } catch { await tx.$executeRaw`ROLLBACK TO SAVEPOINT export_missed_alerts`; }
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
            // FT-16: the delivery list is read inside the owner's transaction (app_actor = the owner);
            // outside it there is no actor and the read would silently return no deliveries.
            const all = await this.deliveries();
            await this.db.tx.$executeRaw`SAVEPOINT export_sched`;
            try {
              // A PMO pack whose backing content has not landed stays due and is retried; nothing half-built starts.
              if (!(await this.packReady(s.kind))) { await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched`; return true; }
              await this.pruneRecipients(s.id);
              // A retry is a new attempt, not the same start: its own idempotency key, so a failed first attempt never stands in for it.
              const key = `sched-${s.id}-${new Date(s.next_due_at).toISOString()}${s.retries ? '-retry' : ''}`;
              const r = await this.exports.start(auth, bodyOf(s.spec, deliveryFormatOf(all[s.id])), key, (go) => { gos.push(go); }, this.notifyFor(s, all));
              await this.db.tx.$executeRaw`RELEASE SAVEPOINT export_sched`;
              await this.markAttempt(s.id, String(r.id), null, false);
            } catch (e) {
              await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT export_sched`;
              const msg = e instanceof ProblemException ? ((e.getResponse() as { detail?: string }).detail ?? e.message) : (e instanceof Error ? e.message : 'failed');
              // m-16: a first failure keeps the schedule due for one retry; the second failure advances it and notifies the owner.
              await this.markAttempt(s.id, null, String(msg).slice(0, 300), true);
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

  /** Calendar settings (11712); defaults stand until the migration has landed. */
  async calendarSettings(): Promise<CalendarSettings & { version: number; can_edit: boolean }> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: CalendarSettings & { version: number; can_edit: boolean } }[]>(
        Prisma.sql`SELECT reports_calendar_state() AS r`);
      return { ...CALENDAR_DEFAULTS, ...rows[0]!.r };
    } catch { return { ...CALENDAR_DEFAULTS, version: 0, can_edit: false }; }
  }

  async saveCalendarSettings(ifMatch: string | undefined, raw: unknown) {
    const { reason, ...cfg } = parse(calendarSettingsSchema.extend({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const version = ifMatch === undefined ? null : parseIfMatch(ifMatch);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
        Prisma.sql`SELECT admin_set_reports_calendar(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${version}::int) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  /** Delivery subscriptions of the caller (11712), each with its next due day. */
  async listSubscriptions() {
    const rows = await this.db.tx.$queryRaw<{ r: { items: Record<string, unknown>[] } }[]>(
      Prisma.sql`SELECT report_subscription_list() AS r`);
    return {
      items: rows[0]!.r.items.map((i): Record<string, unknown> => ({
        ...i,
        next_due: i.paused ? null : nextDue({
          cadence: i.cadence as CalendarItem['cadence'],
          weekday: (i.weekday as number | null) ?? undefined,
          day_of_month: (i.day_of_month as number | null) ?? undefined,
        }),
      })),
    };
  }

  async saveSubscription(raw: unknown) {
    const b = parse(subscriptionSchema, raw);
    if (b.cadence === 'weekly' && b.weekday === undefined) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/weekday', code: 'invalid', message: 'A weekly subscription needs a weekday.' }] });
    }
    if (b.cadence === 'monthly' && b.day_of_month === undefined) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/day_of_month', code: 'invalid', message: 'A monthly subscription needs a day of month.' }] });
    }
    try {
      const rows = await this.db.tx.$queryRaw<{ r: unknown }[]>(
        Prisma.sql`SELECT report_subscription_save(${JSON.stringify(b)}::jsonb) AS r`);
      return rows[0]!.r;
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  async removeSubscription(id: string): Promise<void> {
    const u = parse(z.string().uuid(), id);
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT report_subscription_remove(${u}::uuid)`);
    } catch (e) { throw mapDbError(e) ?? e; }
  }

  /**
   * The scheduling calendar (11712): the caller's schedules and subscriptions
   * expanded over a window (at most 62 days), grouped by day with load,
   * weekend flags and same-hour conflicts.
   */
  async calendar(fromRaw?: string, toRaw?: string) {
    const cfg = await this.calendarSettings();
    if (!cfg.calendar_enabled) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/calendar_enabled', code: 'disabled', message: 'The scheduling calendar is off in Settings.' }] });
    }
    const today = new Date().toISOString().slice(0, 10);
    const from = fromRaw ?? today;
    const to = toRaw ?? new Date(Date.parse(today) + 29 * 86400000).toISOString().slice(0, 10);
    const span = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || Number.isNaN(span) || span < 0 || span > 61) {
      throw new ProblemException(422, 'validation_failed', { errors: [{ path: '/to', code: 'invalid', message: 'The calendar window is 1 to 62 days.' }] });
    }
    const schedules = ((await this.list()).items as Record<string, unknown>[]).map((i): CalendarItem => ({
      id: String(i.id), name: String(i.name), kind: String(i.kind ?? 'report'),
      cadence: i.cadence as CalendarItem['cadence'],
      weekday: (i.weekday as number | undefined), day_of_month: (i.day_of_month as number | undefined),
      send_time: (i.send_time as number | undefined) ?? cfg.default_send_time,
      enabled: i.enabled !== false, deleted: i.deleted === true,
      recipients: Array.isArray(i.recipients) ? (i.recipients as string[]) : [],
      next_due_at: (i.next_due_at as string | null) ?? null,
      last_error: (i.last_error as string | null) ?? null,
      definition_version: (i.definition_version as number | null) ?? null,
      version_mode: (i.version_mode as 'follow' | 'pin' | undefined) ?? cfg.schedule_version_mode,
    }));
    let subs: CalendarItem[];
    try {
      subs = (await this.listSubscriptions()).items.map((i): CalendarItem => ({
        id: String(i.id), name: String(i.name), kind: `subscription:${String(i.target_kind)}`,
        cadence: i.cadence as CalendarItem['cadence'],
        weekday: (i.weekday as number | null) ?? undefined,
        day_of_month: (i.day_of_month as number | null) ?? undefined,
        send_time: (i.send_time as number | undefined) ?? cfg.default_send_time,
        paused: i.paused === true,
        definition_version: (i.definition_version as number | null) ?? null,
        version_mode: (i.version_mode as 'follow' | 'pin' | undefined) ?? cfg.schedule_version_mode,
      }));
    } catch { subs = []; }
    return { settings: cfg, ...buildCalendar([...schedules, ...subs], from, to, cfg) };
  }
}
