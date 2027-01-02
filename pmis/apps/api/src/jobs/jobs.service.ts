import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from './unified-scheduler';
import { SyslogService } from '../auth/syslog.service';
import { APP_CONFIG, AppConfig } from '../config/config';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { JobRunsService } from './job-runs.service';
import { applyContext, jobContext } from '../logs/context';
import { JobRunsService } from '../logs/job-runs.service';
import { DashboardExtrasService } from '../dashboard/dashboard-extras.service';
import { AutomationFlowsService } from './automation-flows.service';
import { engineDispatchPlan, parseEngineConflictSettings } from './event-coverage-registry';
import { jobHour, onJobHoursChange } from '../common/job-hours';
import { gated, jobEnabled } from './job-gate';
import { AiService } from '../ai/ai.service';
import { redactText } from '../ai/ai.client';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

const JOB_HOUR = 2;
export const JOB_TIME_ZONE = 'Africa/Tripoli';
/** 0530 (B1): what one hourly policy step wrote (counts by name) and the digests it ran. */
export type PolicyTickResult = Record<string, number>;
const POLICY_TICK_MS = 3_600_000;
/** FT-42 (migration 9625): the Jira sync tick, every 5 minutes; the stored sync_interval_minutes decides whether a pass is due. */
const JIRA_SYNC_TICK_MS = 300_000;
/** AUTO-18: the automation event bus drains every minute (was hourly-only), so an activated flow fires within 2 minutes; the registry switch + orchestration switches still gate it. */
const EVENT_BUS_TICK_MS = 60_000;

export interface DailyJobResult {
  /** open tasks whose SLA terms changed because a future-dated SLA version took effect */
  slaApplied: number;
  /** tentative-holiday reminders sent to the System Admins */
  reminders: number;
  /** sites stored by the weekly dashboard snapshot of this run (absent when no snapshot was due) */
  snapshots?: number;
  /** P4b (migration 0061): team safety certificate alerts (D145b, information only) and running-order mismatch alerts (Q145) written by this run */
  contractorAlerts?: number;
  /** Q245 (migration 0067): 1 when calendar.official_confirmed was reset because a new year began (job_runs row `calendar_year_reset`, audited) */
  calendarReset?: number;
  /** 0165: SLA escalation notifications (notify only) written by this run */
  slaEscalations?: number;
  /** 0166: weekly digest notifications (in-app only) written by this run; only on the week's Sunday */
  digests?: number;
  /** 0714: daily digest notifications (in-app only) written by this run */
  dailyDigests?: number;
  /** 0342: alert rule notifications (in-app only) written by this run */
  alertRules?: number;
  /** 4234 (G-C10): entry drafts the daily job created for the due PM schedules that opted into automatic creation */
  pmSchedules?: number;
  linkProposals?: number;
  /** 4297 (I-1): automation rule actions executed by this run (notifications written plus proposals made plus PM drafts created) */
  automationFlows?: number;
  /** 0702 (L8): first-time notices to the System Admins about a module with registers and no permission grants */
  noGrantNotices?: number;
  /** 0360 (A3): expiry radar notices (in-app only) written by this run */
  expiryNotices?: number;
  assetDecommissionProposed?: number;
  assignmentLifecycleNotices?: number;
  /** 0362 (A9): approval digest notices written by this run */
  approvalDigests?: number;
  templateNotices?: number;
  /** 10870: commercial checklist overdue notices (in-app only) written by this run; only when the checklist and its notify_overdue setting are on */
  checklistOverdue?: number;
  /** 10910 (item 8): Excel upload artefact log rows deleted past the retention_days setting */
  excelRetentionPurged?: number;
  /** 1662: AI per-use audit rows deleted by the daily retention sweep (setting ai.config retention_days) */
  aiRetentionDeleted?: number;
  /** PMO bundle J-2 (0.15.9673): PMO ticks run by this run (all ticks are OFF when seeded). */
  pmoTicks?: number;
  plcGovernance?: number;
  pmoControlTower?: number;
  /** 9734: expired ask sessions deleted by the daily ask-memory sweep (ITEM-ASK-MEMORY) */
  aiAskMemoryDeleted?: number;
  aiVisualExpired?: number;
  /** 12644 (ARCH46-44): notifications archived / purged by the unified retention tick (setting notifications.retention) */
  notificationsArchived?: number;
  notificationsPurged?: number;
  /** 9735: index chunks the daily tombstone sweep removed because their source vanished */
  semanticTombstoned?: number;
  /** item 29: engine steps this run executed, in resolved priority order */
  engineDispatch?: string[];
  /** item 29: engines suppressed by tower settings this run (audited, never executed) */
  engineSuppressed?: string[];
  /** AUTO-14 (12844): procurement drafts opened by the daily material_replenishment step */
  materialDrafts?: number;
}

/** The wall-clock parts of an instant in a time zone, and the zone's offset from UTC at that instant (milliseconds). */
function zoneParts(at: Date, tz: string): { y: number; m: number; d: number; offset: number } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(at)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  const asUtc = Date.UTC(p.year as number, (p.month as number) - 1, p.day as number, p.hour as number, p.minute as number, p.second as number);
  return { y: p.year as number, m: p.month as number, d: p.day as number, offset: asUtc - Math.floor(at.getTime() / 1000) * 1000 };
}

/** The next instant, after `now`, at which the wall clock of the zone shows `hour`:00. */
export function nextRunAt(now: Date, tz: string = JOB_TIME_ZONE, hour: number = JOB_HOUR): Date {
  const here = zoneParts(now, tz);
  for (let k = 0; k < 3; k++) {
    const wall = Date.UTC(here.y, here.m - 1, here.d + k, hour, 0, 0);
    let at = wall - here.offset;
    at = wall - zoneParts(new Date(at), tz).offset;         // the offset of that day (a zone with daylight saving time)
    if (at > now.getTime()) return new Date(at);
  }
  return new Date(now.getTime() + 86_400_000);
}

/**
 * The daily job (owner answer Q84): applies the SLA versions whose date has come (sla_apply_due_sets) and sends the 14-day reminder of tentative
 * holidays to the System Admins (cal_tentative_reminders). It runs once at start-up and then every day at 02:00 Africa/Tripoli, only when
 * JOBS_ENABLED is on (default on, off when NODE_ENV=test). It is a plain timer inside the API process: the stack names BullMQ with Redis, which is
 * not installed on the server yet; the two database functions are idempotent, so a later move to BullMQ changes only who calls them.
 * The dashboard snapshots (dash_snapshot_weekly, migration 0046, Q127) are taken by the same run: the weekly one on Thursday (setting dashboard.snapshot_weekday, 4 since 0059, D186)
 * and the month-end one on the last day of the month, each date once, with a catch-up of a due date missed in the last dashboard.snapshot_catchup_days (7);
 * a failure there is logged and does not stop the rest.
 * Safe to repeat: a second run the same day finds nothing to apply and nobody left to remind. An advisory lock keeps two API processes from running it together.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Jobs');
  private policyInflight: Promise<PolicyTickResult | null> | undefined;
  private jiraSyncTimer: NodeJS.Timeout | undefined;
  private minuteTicks = 0;
  private jiraSyncInflight: Promise<Record<string, unknown> | null> | undefined;
  private inflight: Promise<DailyJobResult | null> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private offHours: (() => void) | undefined;
  /** The outcome of the last run (also when it did nothing); null until the first run ends. */
  lastRun: { at: Date; result: DailyJobResult | null; error?: string } | null = null;
  nextRun: Date | null = null;

  constructor(
    private readonly db: DbService,
    private readonly syslog: SyslogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly runs: JobRunsService,
    private readonly dash: DashboardExtrasService,
    private readonly ai: AiService,
    private readonly automation: AutomationFlowsService,
    private readonly ext: ExternalIntegrationsService,
  ) {}

  // (8078) external-channel digest + expiry state is held in the database; the doors decide everything.

  get enabled(): boolean {
    return this.config.jobsEnabled;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.jobsEnabled) return;
    // Unified scheduler audit/DLQ: every loop failure writes one audit
    // row and one deduped outbox event (per code and hour), so a broken
    // loop is visible in the dead-letter instead of only in logs.
    unifiedScheduler.setReporter(async (code, outcome, error) => {
      if (outcome !== 'failed') return;
      await this.syslog.write('error', `scheduled loop ${code} failed`, { code, error: error ?? 'failed' });
      const bucket = new Date().toISOString().slice(0, 13);
      await this.db.client.$queryRaw`
        SELECT automation_emit_event('scheduler', 'loop_failed',
          ${JSON.stringify({ code, error: (error ?? 'failed').slice(0, 500) })}::jsonb,
          ${`scheduler:${code}:${bucket}`})`.catch(() => undefined);
    });
    await this.scheduleNext();
    this.offHours = onJobHoursChange(() => { if (this.timer) clearTimeout(this.timer); void this.scheduleNext(); });   // 2772: an admin changed the hour
    void this.runScheduled();                               // once at start-up; never blocks the listen
    unifiedScheduler.register('notification_policy', POLICY_TICK_MS, () => this.runPolicyTick());   // 0530 (B1): the notification policy, every hour
    void this.runPolicyTick();
    // One minute wheel, no new timer (engines guard 2): the event bus
    // drains every minute (AUTO-18) and the Jira sync rides every fifth
    // tick (FT-42, every 5 minutes; its stored interval still gates a pass).
    this.jiraSyncTimer = setInterval(() => {
      this.minuteTicks += 1;
      void this.automationEventBusTick().catch(() => undefined);
      if (this.minuteTicks % (JIRA_SYNC_TICK_MS / EVENT_BUS_TICK_MS) === 0) void this.runJiraSyncTick();
    }, EVENT_BUS_TICK_MS);
    this.jiraSyncTimer.unref();
    void this.runJiraSyncTick();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.offHours?.();
    unifiedScheduler.unregister('notification_policy');
    if (this.policyInflight) await this.policyInflight.catch(() => undefined);
    unifiedScheduler.unregister('jira_sync_tick');
    if (this.jiraSyncInflight) await this.jiraSyncInflight.catch(() => undefined);
    if (this.timer) clearTimeout(this.timer);
    if (this.inflight) await this.inflight.catch(() => undefined);
  }

  /** The timer's door: the registry switch `daily` (8040) pauses the scheduled pass; the audited run-now door calls runOnce directly. */
  async runScheduled(): Promise<DailyJobResult | null> {
    if (!(await jobEnabled(this.db, 'daily'))) return null;
    return this.runOnce();
  }

  /** Runs the job now. Never throws; returns null when another process holds the lock or the run failed. */
  runOnce(): Promise<DailyJobResult | null> {
    if (this.inflight) return this.inflight;
    const p = this.execute().finally(() => {
      this.inflight = undefined;
    });
    this.inflight = p;
    return p;
  }

  private async execute(): Promise<DailyJobResult | null> {
    // migration 0045: every run is a job_runs row, and its audit rows say via = job, job_name = daily
    const run = await this.runs.start('daily');
    try {
      const result: DailyJobResult | null = await this.db.client.$transaction(async (tx): Promise<DailyJobResult | null> => {
        const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workspace.daily_job')) AS ok`;
        if (!lock[0]?.ok) return null;
        await this.runs.context(tx, 'daily');
        const applied = await tx.$queryRaw<{ n: number }[]>`SELECT sla_apply_due_sets() AS n`;
        // 0849 (B-025): the days come from the setting calendar.tentative_reminder_days (default 14).
        const reminded = await tx.$queryRaw<{ n: number }[]>`SELECT cal_tentative_reminders(coalesce((calc_setting('calendar.tentative_reminder_days', '14'::jsonb) #>> '{}')::integer, 14)) AS n`;
        return { slaApplied: Number(applied[0]?.n ?? 0), reminders: Number(reminded[0]?.n ?? 0) };
      }, { maxWait: 10_000, timeout: 60_000 });
      if (result) {
        const snapshots = await this.snapshot();
        if (snapshots > 0) result.snapshots = snapshots;
        const alerts = await this.contractorAlerts();
        if (alerts > 0) result.contractorAlerts = alerts;
        const reset = await this.calendarYearReset();
        if (reset > 0) result.calendarReset = reset;
        const escalated = await this.escalationEngine();
        if (escalated > 0) result.slaEscalations = escalated;
        // One engine priority at dispatch (item 29, runtime-wired): the
        // daily engine steps are resolved by resolveEngineConflicts (via
        // engineDispatchPlan) under the live tower settings, so a
        // settings-disabled engine is suppressed and audited instead of
        // executed, and a settings reprioritisation reorders the steps.
        // Canonical order: link proposals, derived values (write-time in
        // the database, no daily step), automation actions, then alert
        // notifications. A settings read failure suppresses the engine
        // pass (fail-closed: an engine switched off in the tower must never
        // execute on a settings error); the rest of the daily run continues.
        const plan = await this.enginePlan();
        result.engineDispatch = plan.order;
        if (plan.suppressed.length > 0) {
          result.engineSuppressed = plan.suppressed;
          await this.syslog.write('info', 'engine dispatch suppressed by settings', {
            suppressed: plan.suppressed.join(','),
            audit: JSON.stringify(plan.audit.filter((a) => a.decision === 'suppressed')),
          });
        }
        for (const engine of plan.order) {
          if (engine === 'link_triggers') {
            const proposed = await this.linkTriggers();
            if (proposed > 0) result.linkProposals = proposed;
          } else if (engine === 'automation_flows') {
            const automated = await this.automationFlows();
            if (automated > 0) result.automationFlows = automated;
          } else if (engine === 'alert_rules') {
            const ruleNotes = await this.alertRules();
            if (ruleNotes > 0) result.alertRules = ruleNotes;
          }
          // derive_rules evaluates at write time in the database: it holds
          // its priority slot in the plan but has no daily step to run.
        }
        const ruleNotes = await this.alertRules();
        if (ruleNotes > 0) result.alertRules = ruleNotes;
        const proposed = await this.linkTriggers();
        if (proposed > 0) result.linkProposals = proposed;
        const created = await this.pmSchedules();
        if (created > 0) result.pmSchedules = created;
        const noGrants = await this.noGrantNotices();
        if (noGrants > 0) result.noGrantNotices = noGrants;
        const expiring = await this.expiryRadar();
        if (expiring > 0) result.expiryNotices = expiring;
        const decommission = await this.assetDecommission();
        if (decommission > 0) result.assetDecommissionProposed = decommission;
        const assignmentLifecycle = await this.fieldAssignmentLifecycle();
        if (assignmentLifecycle > 0) result.assignmentLifecycleNotices = assignmentLifecycle;
        const changed = await this.templateChanges();
        if (changed > 0) result.templateNotices = changed;
        const overdue = await this.checklistOverdue();
        if (overdue > 0) result.checklistOverdue = overdue;
        const purged = await this.excelRetentionPurge();
        if (purged > 0) result.excelRetentionPurged = purged;
        const aiRetained = await this.aiRetention();
        if (aiRetained > 0) result.aiRetentionDeleted = aiRetained;
        const ticks = await this.pmoTicks();
        if (ticks > 0) result.pmoTicks = ticks;
        const askMemory = await this.aiAskMemory();
        if (askMemory > 0) result.aiAskMemoryDeleted = askMemory;
        const visual = await this.aiVisualRetention();
        if (visual > 0) result.aiVisualExpired = visual;
        const tombstoned = await this.semanticTombstones();
        if (tombstoned > 0) result.semanticTombstoned = tombstoned;
        const material = await this.materialReplenishment();
        if (material > 0) result.materialDrafts = material;
        const retention = await this.notificationsRetention();
        if (retention.archived > 0) result.notificationsArchived = retention.archived;
        if (retention.purged > 0) result.notificationsPurged = retention.purged;
      }
      this.lastRun = { at: new Date(), result };
      await this.runs.finish(run, result ? 'ok' : 'skipped', result ? result.slaApplied + result.reminders + (result.snapshots ?? 0) + (result.contractorAlerts ?? 0) + (result.calendarReset ?? 0) : null, null,
        result ? { sla_applied: result.slaApplied, holiday_reminders: result.reminders, dashboard_snapshot_sites: result.snapshots ?? 0, contractor_alerts: result.contractorAlerts ?? 0, calendar_reset: result.calendarReset ?? 0 } : { reason: 'locked' });
      if (result && (result.slaApplied > 0 || result.reminders > 0 || (result.snapshots ?? 0) > 0 || (result.calendarReset ?? 0) > 0)) {
        await this.syslog.write('info', 'daily job ran', { sla_applied: result.slaApplied, holiday_reminders: result.reminders, dashboard_snapshot_sites: result.snapshots ?? 0, calendar_reset: result.calendarReset ?? 0 });
      }
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      this.lastRun = { at: new Date(), result: null, error: message };
      await this.runs.finish(run, 'failed', null, message);
      this.log.warn(`daily job failed: ${message}`);
      await this.syslog.write('error', 'daily job failed', { error: message });
      return null;
    }
  }

  /**
   * 0530 (B1): the hourly step of the notification policy (setting notifications.policy): approval reminders and escalations, the no-holder alert, the idle-task alert and the
   * retention of old notices (database function notif_policy_tick), then, once the policy digest hour has come in the policy time zone, the approval digest (0362) and the
   * weekly digest (0166, Sundays only). All of it is idempotent: a later run of the same day writes nothing twice. Never throws.
   * The sales-readiness tick (9968) rides this hourly step but is independent of the notification_policy switch:
   * it is judged only by its own sales_readiness registry row, so switching notifications off (or a failed/locked
   * policy tick) never blocks license-expiry notices, the audit seal or retention.
   */
  runPolicyTick(): Promise<PolicyTickResult | null> {
    if (this.policyInflight) return this.policyInflight;
    const p = this.policyStep().finally(() => {
      this.policyInflight = undefined;
    });
    this.policyInflight = p;
    return p;
  }

  /** FR-8 (1097) + Report2 A2 (8040): the scheduler registry; seeded-ON loops fail open on a missing row/read error, seeded-OFF loops (sales_readiness) fail closed. */
  /**
   * FT-42 (migration 9625): the Jira sync tick, every 5 minutes (registry code jira_sync). The stored
   * sync_interval_minutes decides whether a pass is due; the pass itself honours direction and
   * conflict_policy. A switched-off registry row or a not-yet-due interval writes a `skipped` run row
   * and does no work. Never throws; null when gated off or failed.
   */
  runJiraSyncTick(): Promise<Record<string, unknown> | null> {
    if (this.jiraSyncInflight) return this.jiraSyncInflight;
    const p = this.jiraSyncStep().finally(() => {
      this.jiraSyncInflight = undefined;
    });
    this.jiraSyncInflight = p;
    return p;
  }

  private async jiraSyncStep(): Promise<Record<string, unknown> | null> {
    if (!(await this.jobEnabled('jira_sync'))) return null;
    const run = await this.runs.start('jira_sync');
    try {
      const r = (await this.ext.jiraSyncTick()) as unknown as Record<string, unknown>;
      const due = r.due === true;
      const counts = r.counts as Record<string, number> | undefined;
      const n = counts ? Object.values(counts).reduce((x, y) => x + Number(y), 0) : null;
      await this.runs.finish(run, due ? 'ok' : 'skipped', n, null,
        due ? null : { reason: typeof r.reason === 'string' ? r.reason : 'not due' });
      return r;
    } catch (e) {
      const message = e instanceof Error ? (e.message.split('\n')[0] ?? 'jira sync tick failed') : 'jira sync tick failed';
      await this.runs.finish(run, 'failed', null, message);
      this.log.warn(`jira sync tick failed: ${message}`);
      return null;
    }
  }

  /** AUTO-14 (12844): daily shortage-to-PR (registry code material_replenishment). */
  private async materialReplenishment(): Promise<number> {
    if (!(await this.jobEnabled('material_replenishment'))) return 0;
    const n = await this.runs.run('material_replenishment', async (tx) => {
      const r = await tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT wh_shortage_to_pr() AS j`;
      return Number(r[0]?.j?.drafts ?? 0);
    });
    if (n === null) {
      this.log.warn('material replenishment failed');
      return 0;
    }
    return n;
  }

  private jobEnabled(code: Parameters<typeof jobEnabled>[1]): Promise<boolean> {
    // Migration 9506: job_enabled has a door (signed-in person or signed job), so the loop asks inside a signed job context.
    return this.db.client.$transaction(async (tx) => {
      await this.runs.context(tx, 'job_registry');
      return jobEnabled({ client: tx } as unknown as DbService, code);
    });
  }

  private async policyStep(): Promise<PolicyTickResult | null> {
    const result: PolicyTickResult = {};
    if (await this.jobEnabled('notification_policy')) {
      const policy = await this.notificationPolicyStep();
      if (policy) Object.assign(result, policy);
    }
    // 9968: sales-readiness expiry notices, audit seal and retention through
    // the one central tick (sales_readiness_tick), independent of the
    // notification_policy switch above; its own registry switch is seeded
    // OFF, so this costs one gate read until an admin activates it.
    const sales = await this.salesReadinessTick();
    if (sales > 0) result.salesReadiness = sales;
    // 9999993: the unified SLA/approval/due-date escalation engine on
    // the hourly step, independent of the notification_policy switch;
    // each ladder's registry row still decides inside the SQL door
    // (approval_escalation seeded OFF). The former separate SLA and
    // approval ladder calls are gone: this is the one owner door.
    const approvalEscalation = await this.escalationEngine();
    if (approvalEscalation > 0) result.approvalEscalation = approvalEscalation;
    // 9999997: attachment retention sweep over the unified store
    // (legal hold wins; events on the one outbox, nothing deleted here).
    const retention = await this.runs.run('attachment_retention', async (tx) =>
      Number((await tx.$queryRaw<{ n: number }[]>`SELECT attachment_retention_sweep() AS n`)[0]?.n ?? 0));
    if (retention !== null && retention > 0) result.attachmentRetention = retention;
    // 12340: steering committee automation (voting/ack deadlines, reminders,
    // undecided re-present/escalation, safe effect retry) on the hourly step,
    // independent of the notification_policy switch; its own registry row
    // (steering_committee, seeded ON) is the admin switch. Never approves.
    const steering = await this.steeringCommitteeTick();
    if (steering > 0) result.steeringCommittee = steering;
    // 9919: absence approval delegation (expiry notices once, backfill of
    // absences recorded before the switch/delegate existed) on the hourly
    // step; its own registry row (absence_delegation) is the admin switch.
    const absenceDelegation = await this.absenceDelegationTick();
    if (absenceDelegation > 0) result.absenceDelegation = absenceDelegation;
    // 4298 (architecture item 17): the automation event bus drain on the
    // hourly step, independent of the notification_policy switch; its own
    // registry row (automation_event_bus) is seeded OFF, so this costs one
    // gate read until an admin activates the tick and the orchestration
    // switches. Ordered, deduped, dead-letter visible (4297 + 4298).
    const bus = await this.automationEventBusTick();
    if (bus > 0) result.automationEventBus = bus;
    // 99958 (OPS-03/OPS-02): saga due retries, stale compensations and
    // overdue conflict reviews on the hourly step; its own registry row
    // (automation_reliability) is seeded OFF, the activation lock.
    const reliability = await this.automationReliabilityTick();
    if (reliability > 0) result.automationReliability = reliability;
    // PMO-11 (202612310605): PLC governance escalation on the hourly step; its own
    // registry row (plc_governance, seeded ON) is the admin switch and the
    // SQL door returns at once while pmo.plc.governance.enabled=false.
    // A timeout escalates, never approves.
    const plcGov = await this.plcGovernanceTick();
    if (plcGov > 0) result.plcGovernance = plcGov;
    // PMO-08 (202612310602): control-tower scan + SLA escalation hourly, same
    // pattern; registry row pmo_control_tower seeded ON, the predictive
    // settings switch is the second gate inside the SQL door.
    const tower = await this.controlTowerTick();
    if (tower > 0) result.pmoControlTower = tower;
    return result;
  }

  /** The notification-policy part of the hourly step; null when its tick failed or was locked. */
  private async notificationPolicyStep(): Promise<PolicyTickResult | null> {
    let counts: Record<string, number> = {};
    let due = false;
    const tick = await this.runs.run('notification_policy', async (tx) => {
      const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workspace.notification_policy')) AS ok`;
      if (!lock[0]?.ok) return 0;
      const r = await tx.$queryRaw<{ t: { t?: Record<string, number> } }[]>`SELECT engine_steps_run('notif_policy', '{}'::jsonb) AS t`;
      counts = r[0]?.t?.t ?? {};
      // 0472: photo slots below their minimum (setting media.gallery); the same lock and transaction as the policy tick
      const media = (await tx.$queryRaw<{ n: number }[]>`SELECT media_notify_tick() AS n`)[0]?.n ?? 0;
      if (media > 0) counts = { ...counts, mediaMinPhotos: Number(media) };
      // 999686: public share links ride the same hourly step (expiry warning, stop expired, revoke orphaned); no parallel cron
      const share = (await tx.$queryRaw<{ r: Record<string, number> }[]>`SELECT share_link_tick() AS r`)[0]?.r ?? {};
      const shareTotal = Object.values(share).reduce((x, y) => x + Number(y), 0);
      if (shareTotal > 0) counts = { ...counts, shareLinks: shareTotal };
      // 202612302015: methodology linkage scan (WIP/aging/sprint/gate/handover)
      // rides the same hourly step; deduped notices + one Outbox event each.
      const linkageReady = (await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT to_regprocedure('public.methodology_linkage_scan(timestamptz)') IS NOT NULL AS ok`)[0]?.ok;
      if (linkageReady) {
        const linkage = (await tx.$queryRaw<{ r: Record<string, number> }[]>`SELECT methodology_linkage_scan() AS r`)[0]?.r ?? {};
        const linkageTotal = ['wip', 'aging', 'sprint', 'gate', 'handover', 'hybrid', 'sla']
          .reduce((x, k) => x + Number(linkage[k] ?? 0), 0);
        if (linkageTotal > 0) counts = { ...counts, methodologyLinkage: linkageTotal };
      }
      // 1008 (FINAL-T5 b): notify-only escalation of unread notices (setting notifications.escalation, empty by default); same lock and transaction
      const esc = (await tx.$queryRaw<{ n: number }[]>`SELECT notif_escalation_tick_checked() AS n`)[0]?.n ?? 0;
      if (esc > 0) counts = { ...counts, escalation: Number(esc) };
      // 9652: the quiet-time summary and the channel digest (setting notifications.quiet_summary, both off by default); same lock and transaction
      const quiet = (await tx.$queryRaw<{ n: number }[]>`SELECT notif_quiet_tick() AS n`)[0]?.n ?? 0;
      if (quiet > 0) counts = { ...counts, quietSummary: Number(quiet) };
      due = (await tx.$queryRaw<{ d: boolean }[]>`SELECT notif_digest_due() AS d`)[0]?.d === true;
      return Object.values(counts).reduce((x, y) => x + Number(y), 0);
    });
    if (tick === null) {
      this.log.warn('notification policy tick failed or was locked');
      return null;
    }
    const result: PolicyTickResult = { ...counts };
    // SLA/approval escalation notices run through the unified engine in
    // policyStep (escalationEngine), not as a separate ladder here.
    const semantic = await this.semanticIngest();
    if (semantic > 0) result.semanticIndexed = semantic;
    if (due) {
      const approvals = await this.approvalDigest();
      if (approvals > 0) result.approvalDigests = approvals;
      const digests = await this.weeklyDigest();
      if (digests > 0) result.digests = digests;
      const daily = await this.dailyDigest();
      if (daily > 0) result.dailyDigests = daily;
    }
    // 8078: the external-channel email bridge runs on every tick, independent of the in-app digest hour: guests whose
    // cadence is due get their digest mail, then guests whose access lifetime ran out leave their channels. Never throws.
    const external = await this.externalBridgeTick();
    if (external > 0) result.externalDigests = external;
    // 8080: the Ask retention sweep on every tick; the door reads the setting itself, so an untouched switch costs one
    // cheap call. Never throws.
    await this.askRetentionTick();
    return result;
  }
  /** 10910 (item 8): delete Excel upload artefact log rows older than the retention_days setting; a failure leaves the other steps alone. */
  private async excelRetentionPurge(): Promise<number> {
    try {
      const r = await this.db.client.$queryRaw<{ n: number }[]>`SELECT excel_retention_purge() AS n`;
      return Number(r[0]?.n ?? 0);
    } catch (e) {
      this.log.warn(`excel retention purge failed: ${e instanceof Error ? e.message : 'failed'}`);
      return 0;
    }
  }


  /** 9968: one pass of the sales-readiness tick (license/support expiry notices, periodic audit seal,
   * backup/export journal retention) through the central hourly step; no parallel engine. The
   * sales_readiness registry switch is seeded OFF (declared activation lock). Never throws. */
  private async salesReadinessTick(): Promise<number> {
    if (!(await this.jobEnabled('sales_readiness'))) return 0;
    const n = await this.runs.run('sales_readiness', async (tx) => {
      const r = await tx.$queryRaw<{ t: Record<string, number> }[]>`SELECT sales_readiness_tick() AS t`;
      return Object.values(r[0]?.t ?? {}).reduce((x, y) => x + Number(y), 0);
    });
    if (n === null) {
      this.log.warn('sales readiness tick failed');
      await this.syslog.write('error', 'sales readiness tick failed', {});
      return 0;
    }
    return n;
  }

  /** One approval-escalation pass on its own: the same gated pass the
   * hourly step runs (policyStep), so the registry row OFF is a no-op and
   * an activated row runs the tick once. The timer still reaches it only
   * through runPolicyTick; this door lets a caller prove this one loop
   * without running every other hourly loop over the whole database.
   * Never throws; returns the notices written. */
  runApprovalEscalationTick(): Promise<number> {
    return this.escalationEngine();
  }

  /** 9999993: one pass of the unified SLA/approval/due-date escalation
   * engine (escalation_engine_tick). The SQL door dedupes per minute
   * bucket, honours each ladder's registry switch, and records every
   * ladder outcome in escalation_events. Never throws; returns the
   * notices written across the three ladders. */
  private async escalationEngine(): Promise<number> {
    let total = 0;
    const ran = await this.runs.run('escalation_engine', async (tx) => {
      const r = await tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT escalation_engine_tick() AS j`;
      total = Object.values(r[0]?.j ?? {})
        .reduce((sum: number, v) => sum + (typeof v === 'number' ? v : 0), 0);
      return total;
    });
    if (ran === null) {
      this.log.warn('escalation engine tick failed');
      await this.syslog.write('error', 'escalation engine tick failed', {});
      return 0;
    }
    return total;
  }


  /** 12340: one pass of the steering committee automation tick. The SQL door
   *  reads every deadline from the frozen settings snapshot, dedupes notices,
   *  re-presents or escalates undecided rounds and retries failed effects
   *  safely; silence never becomes an approval. Never throws. */
  private async steeringCommitteeTick(): Promise<number> {
    let n: number | null = 0;
    // Architecture item 18: one pass per code across replicated workers —
    // the single-operation advisory lock wraps the whole pass; the loser
    // skips this tick. The registry check stays the signed-context one.
    const ran = await gated(this.db, 'steering_committee', async () => {
      n = await this.runs.run('steering_committee', async (tx) => {
      const r = await tx.$queryRaw<{ t: Record<string, unknown> }[]>`SELECT steering_automation_run() AS t`;
      const t = r[0]?.t ?? {};
      const follow = (t.follow_up ?? {}) as Record<string, number>;
        return Number(t.auto_triaged ?? 0) + Number(t.auto_returned ?? 0)
          + Object.values(follow).reduce((x, y) => x + Number(y), 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) {
      this.log.warn('steering committee tick failed');
      await this.syslog.write('error', 'steering committee tick failed', {});
      return 0;
    }
    return n;
  }

  /** PMO-11: one hourly PLC governance escalation pass (202612310605 SQL door). Never throws, never approves. */
  private async plcGovernanceTick(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'plc_governance', async () => {
      n = await this.runs.run('plc_governance', async (tx) => {
        const r = await tx.$queryRaw<{ t: Record<string, unknown> }[]>`SELECT plc_governance_tick_run() AS t`;
        return Number(r[0]?.t?.escalated ?? 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) { this.log.warn('plc governance tick failed'); await this.syslog.write('error', 'plc governance tick failed', {}); return 0; }
    return n;
  }

  /** PMO-08: one hourly control-tower scan/escalation pass (202612310602 SQL door). Never throws. */
  private async controlTowerTick(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'pmo_control_tower', async () => {
      n = await this.runs.run('pmo_control_tower', async (tx) => {
        const r = await tx.$queryRaw<{ t: Record<string, unknown> }[]>`SELECT pmo_control_tower_scan() AS t`;
        const t = r[0]?.t ?? {};
        return Number(t.opened ?? 0) + Number(t.escalated ?? 0) + Number(t.resolved ?? 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) { this.log.warn('control tower tick failed'); await this.syslog.write('error', 'control tower tick failed', {}); return 0; }
    return n;
  }

  /** 9919: one pass of the absence approval-delegation tick. The SQL door
   *  notifies expiry once and backfills; it never widens a delegation.
   *  Never throws; a failure is logged and leaves the other steps alone. */
  private async absenceDelegationTick(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'absence_delegation', async () => {
      n = await this.runs.run('absence_delegation', async (tx) => {
        const r = await tx.$queryRaw<{ t: Record<string, number> }[]>`SELECT absence_delegation_tick() AS t`;
        return Object.values(r[0]?.t ?? {}).reduce((x, y) => x + Number(y), 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) {
      this.log.warn('absence delegation tick failed');
      await this.syslog.write('error', 'absence delegation tick failed', {});
      return 0;
    }
    return n;
  }

  /** 4298 (architecture item 17): one hourly drain of the automation event
   *  bus — seq order, head-of-line per subject, canonical dedupe, retry and
   *  dead-letter from the admin orchestration settings (4297). Seeded OFF
   *  (automation_event_bus registry row + orchestration switches); the
   *  single-operation lock (item 18) keeps replicated workers to one pass.
   *  Never throws; a failure is logged and leaves the other steps alone. */
  private async automationEventBusTick(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'automation_event_bus', async () => {
      // Item 29: draining the outbox fires automation_flows reactions, so
      // this hourly dispatch obeys the same resolveEngineConflicts plan as
      // the daily pass: tower master or automation_flows switched off (or
      // unreadable tower settings, fail-closed in enginePlan) suppresses
      // the drain and leaves every queued event pending, never fired.
      const plan = await this.enginePlan();
      if (!plan.order.includes('automation_flows')) {
        await this.syslog.write('info', 'event bus drain suppressed by engine settings', {
          suppressed: plan.suppressed.join(','),
          audit: JSON.stringify(plan.audit.filter((a) => a.decision === 'suppressed')),
        });
        return;
      }
      n = await this.runs.run('automation_event_bus', async (tx) => {
        // Items 332+340: shortage scan enqueues warehouse.stock_low (once/item/day)
        // into the one outbox, then the same pass drains it.
        await tx.$queryRaw`SELECT warehouse_stock_low_scan() AS n`;
        const r = await tx.$queryRaw<{ j: { done?: number; dead?: number } }[]>`SELECT automation_outbox_drain() AS j`;
        return Number(r[0]?.j?.done ?? 0) + Number(r[0]?.j?.dead ?? 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) {
      this.log.warn('automation event bus tick failed');
      await this.syslog.write('error', 'automation event bus tick failed', {});
      return 0;
    }
    return n;
  }

  /** 99958 (OPS-01..05): one hourly reliability tick (due saga retries,
   * stale compensations, overdue conflict reviews; alerts only, the
   * ledger doors own every state change). Seeded OFF. Never throws. */
  private async automationReliabilityTick(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'automation_reliability', async () => {
      n = await this.runs.run('automation_reliability', async (tx) => {
        const r = await tx.$queryRaw<{ j: { due_retries?: number; stale_compensations?: number; overdue_reviews?: number } }[]>`SELECT automation_reliability_tick() AS j`;
        const j = r[0]?.j ?? {};
        return Number(j.due_retries ?? 0) + Number(j.stale_compensations ?? 0) + Number(j.overdue_reviews ?? 0);
      });
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) {
      this.log.warn('automation reliability tick failed');
      await this.syslog.write('error', 'automation reliability tick failed', {});
      return 0;
    }
    return n;
  }

  /** 8080: one pass of the Ask retention sweep: conversations idle past the setting's days leave (design
   * docs/spec/connect-ask.md). */
  private async askRetentionTick(): Promise<void> {
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('ask_retention'));
        await tx.$executeRaw`SELECT ask_retention_sweep()`;
      });
    } catch (e) {
      this.log.warn(`ask retention sweep failed: ${(e as Error).message}`);
    }
  }

  /** 8078: one pass of the external-channel email bridge: a digest mail per due guest + channel, then the access sweep.
   * The doors read the switch themselves, so a switched-off bridge costs one cheap call. Returns mails queued. */
  private async externalBridgeTick(): Promise<number> {
    let mailed = 0;
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('external_digest'));
        const due = await tx.$queryRaw<{ r: { user_id: string; email: string; display_name: string; channel_id: string; channel: string; messages: { author: string; body: string }[] | null } }[]>`SELECT msg_external_digest_due() AS r`;
        for (const row of due) {
          const d = row.r;
          const msgs = (d.messages ?? []).slice(-20);
          const body = `Hello ${d.display_name},

New messages in the external channel "${d.channel}":

`
            + msgs.map((m) => `${m.author}: ${m.body}`).join('\n')
            + `

Open the app or reply to this email to answer.

رسائل جديدة في القناة الخارجية «${d.channel}». افتح التطبيق أو ردّ على هذا البريد للإجابة.
`;
          await tx.$executeRaw(Prisma.sql`SELECT msg_external_digest_send(${d.channel_id}::uuid, ${d.user_id}::uuid, ${`Workspace: new messages in "${d.channel}"`}::text, ${body}::text)`);
          mailed += 1;
        }
        await tx.$executeRaw`SELECT msg_external_expire_due()`;
      });
    } catch (e) {
      this.log.warn(`external bridge tick failed: ${(e as Error).message}`);
      return 0;
    }
    return mailed;
  }
  /** 0714 (item 12): the daily digest of what changed for each person, in-app only. Idempotent: a later run of the same day writes nothing twice. */
  private async dailyDigest(): Promise<number> {
    if (!(await this.jobEnabled('daily_digest'))) return 0;
    const n = await this.runs.run('daily_digest', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT daily_digest_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('daily digest failed');
      await this.syslog.write('error', 'daily digest failed', {});
      return 0;
    }
    return n;
  }

  /** The scheduled dashboard snapshots (migrations 0039, 0046); its own transaction and its own lock, so a failure leaves the other job steps alone. Returns the sites stored. */
  private async snapshot(): Promise<number> {
    if (!(await this.jobEnabled('dashboard_snapshot'))) return 0;
    const run = await this.runs.start('dashboard_snapshot');
    try {
      const n = await this.db.client.$transaction(async (tx) => {
        const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workspace.dashboard_snapshot')) AS ok`;
        if (!lock[0]?.ok) return null;
        await this.runs.context(tx, 'dashboard_snapshot');
        const r = await tx.$queryRaw<{ n: number }[]>`SELECT dash_snapshot_weekly() AS n`;
        return Number(r[0]?.n ?? 0);
      }, { maxWait: 10_000, timeout: 120_000 });
      await this.runs.finish(run, n === null ? 'skipped' : 'ok', n, null, n === null ? { reason: 'locked' } : null);
      return n ?? 0;
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(run, 'failed', null, message);
      this.log.warn(`dashboard snapshot failed: ${message}`);
      await this.syslog.write('error', 'dashboard snapshot failed', { error: message });
      return 0;
    }
  }

  /** P4b (migration 0061): contractors_daily_alerts in its own transaction and lock; a failure is logged and leaves the other steps alone. */
  private async contractorAlerts(): Promise<number> {
    if (!(await this.jobEnabled('contractor_alerts'))) return 0;
    const run = await this.runs.start('contractor_alerts');
    try {
      const n = await this.db.client.$transaction(async (tx) => {
        const lock = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('workspace.contractor_alerts')) AS ok`;
        if (!lock[0]?.ok) return null;
        await this.runs.context(tx, 'contractor_alerts');
        const r = await tx.$queryRaw<{ n: number }[]>`SELECT contractors_daily_alerts() AS n`;
        // 0745: the same alert for the documents and certificates of a company (company_documents_daily_alerts)
        const d = await tx.$queryRaw<{ n: number }[]>`SELECT company_documents_daily_alerts() AS n`;
        return Number(r[0]?.n ?? 0) + Number(d[0]?.n ?? 0);
      }, { maxWait: 10_000, timeout: 60_000 });
      await this.runs.finish(run, n === null ? 'skipped' : 'ok', n, null, n === null ? { reason: 'locked' } : null);
      return n ?? 0;
    } catch (e) {
      const message = e instanceof Error ? e.message.split('\n')[0] ?? 'failed' : 'failed';
      await this.runs.finish(run, 'failed', null, message);
      this.log.warn(`contractor alerts failed: ${message}`);
      await this.syslog.write('error', 'contractor alerts failed', { error: message });
      return 0;
    }
  }

  /**
   * Q245 (migration 0067): the setting calendar.official_confirmed goes back to false when a new year began (1 January, Africa/Tripoli), so the "calendar not
   * confirmed" banner returns until the new year's dates are confirmed. A job of its own: its own job_runs row `calendar_year_reset` (rows = 1 when it reset)
   * and an audit row written by the database; a failure is logged and leaves the other steps alone.
   */
  private async calendarYearReset(): Promise<number> {
    if (!(await this.jobEnabled('calendar_year_reset'))) return 0;
    const n = await this.runs.run('calendar_year_reset', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT cal_official_confirmed_reset() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('calendar year reset failed');
      await this.syslog.write('error', 'calendar year reset failed', {});
      return 0;
    }
    return n;
  }

  /** 0166: the weekly digest, in-app only; the database function does nothing except on a Sunday and writes one notification per person per week. A failure is logged and leaves the other steps alone. */
  private async weeklyDigest(): Promise<number> {
    if (!(await this.jobEnabled('weekly_digest'))) return 0;
    const n = await this.runs.run('weekly_digest', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT weekly_digest_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('weekly digest failed');
      await this.syslog.write('error', 'weekly digest failed', {});
      return 0;
    }
    return n;
  }

  /** 0342: the generic alert rules, in-app notifications only; alert_rules_run finds the targets of the day and writes one notification per
   * recipient per rule per period and target (deduped), so a second run the same day adds nothing. A failure is logged and leaves the other steps alone. */
  private async alertRules(): Promise<number> {
    if (!(await this.jobEnabled('alert_rules'))) return 0;
    const n = await this.runs.run('alert_rules', async (tx) => {
      const base = Number((await tx.$queryRaw<{ n: { n?: number } }[]>`SELECT engine_steps_run('alert_rules', '{}'::jsonb) AS n`)[0]?.n?.n ?? 0);
      // 0348: the kpi_threshold rules compare the live system-wide KPI values with each rule's own editable threshold.
      const values = await this.dash.kpiValuesForJob();
      const kpi = Number((await tx.$queryRaw<{ n: number }[]>`SELECT alert_rules_kpi_run(${JSON.stringify(values)}::jsonb) AS n`)[0]?.n ?? 0);
      // 0614: the run history and one audit row per rule that fired, written by the system (no actor), in the same transaction
      await tx.$queryRaw`SELECT alert_rules_runs_record() AS n`;
      return base + kpi;
    });
    if (n === null) {
      this.log.warn('alert rules failed');
      await this.syslog.write('error', 'alert rules failed', {});
      return 0;
    }
    return n;
  }

  /** Item 29: the resolved daily engine plan under the live tower
   * settings (automation_tower_cfg, the same door the Control Tower
   * reads). Never throws, fail-closed: unreadable settings suppress every
   * engine in this pass instead of running one an admin switched off. */
  private async enginePlan(): Promise<ReturnType<typeof engineDispatchPlan>> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: unknown }[]>`SELECT automation_tower_cfg() AS j`;
      return engineDispatchPlan(parseEngineConflictSettings(rows[0]?.j));
    } catch (e) {
      this.log.warn(`engine dispatch settings unreadable, engines suppressed: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
      await this.syslog.write('error', 'engine dispatch suppressed: tower settings unreadable', {});
      return engineDispatchPlan({ masterEnabled: false });
    }
  }

  /** 0629 (L5): the link triggers propose, never write: one proposal per trigger and source version, a notice to the entry holders of the target row. */
  private async linkTriggers(): Promise<number> {
    if (!(await this.jobEnabled('link_triggers'))) return 0;
    const n = await this.runs.run('link_triggers', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT link_triggers_run() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('link triggers failed');
      await this.syslog.write('error', 'link triggers failed', {});
      return 0;
    }
    return n;
  }

  /** 4297 (I-1): the automation rules: trigger + conditions + actions. The service narrows the pending targets with the compiled conditions and
   * fires them one by one (the database claims each fire row, so a second run adds nothing), then one PM draft per pm action of a rule that fired.
   * A failure is logged and leaves the other steps alone. */
  private async automationFlows(): Promise<number> {
    let n: number | null = 0;
    const ran = await gated(this.db, 'automation_flows', async () => {
      n = await this.runs.run('automation_flows', async (tx) => this.automation.runDaily(tx));
    }, (code) => this.jobEnabled(code));
    if (!ran) return 0;
    if (n === null) {
      this.log.warn('automation rules failed');
      await this.syslog.write('error', 'automation rules failed', {});
      return 0;
    }
    return n;
  }

  /** PMO bundle J-2 (0.15.9673): the six PMO ticks (risk snapshot, contract expiry, allocation expiry, financial overrun, benefit review due, gate due). All ticks are OFF when seeded, so nothing runs until a System Admin switches one on; runtime activation happens only in the isolated test environment later. A failure is logged and leaves the other steps alone. */
  private async pmoTicks(): Promise<number> {
    if (!(await this.jobEnabled('pmo_ticks'))) return 0;
    const n = await this.runs.run('pmo_ticks', async (tx) => Number((await tx.$queryRaw<{ ran: number }[]>`SELECT (pmo_tick_run_all() ->> 'ran')::int AS ran`)[0]?.ran ?? 0));
    if (n === null) {
      this.log.warn('pmo ticks failed');
      await this.syslog.write('error', 'pmo ticks failed', {});
      return 0;
    }
    return n;
  }

  /** 4234 (G-C10): the due PM schedules that opted into automatic creation: one entry draft each, as the named user, through the register's own create path. A failure is logged and leaves the other steps alone. */
  private async pmSchedules(): Promise<number> {
    if (!(await this.jobEnabled('pm_schedules'))) return 0;
    // 4234: the job lists the due schedules; each one then runs in its own transaction whose signed job context names the schedule's creator.
    const n = await this.runs.run('pm_schedules', async (tx) => {
      const due = (await tx.$queryRaw<{ r: { id: string; by: string }[] | null }[]>`SELECT pm_schedules_auto_due() AS r`)[0]?.r ?? [];
      let created = 0;
      for (const s of due) {
        const ctx = { ...jobContext('pm_schedules'), userId: s.by };
        try {
          await this.db.client.$transaction(async (t) => {
            await applyContext(t, ctx);
            created += Number((await t.$queryRaw<{ n: number }[]>`SELECT pm_schedule_auto_create_one(${s.id}::text) AS n`)[0]?.n ?? 0);
          });
        } catch (e) {
          const msg = e instanceof Error ? (e.message.split('\n')[0] ?? 'failed') : 'failed';
          await this.db.client
            .$transaction(async (t) => {
              await applyContext(t, ctx);
              await t.$queryRaw`SELECT pm_schedule_auto_failed(${s.id}::text, ${msg}::text)`;
            })
            .catch((err: unknown) => { console.warn('[p1] jobs.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
        }
      }
      return created;
    });
    if (n === null) {
      this.log.warn('pm schedules failed');
      await this.syslog.write('error', 'pm schedules failed', {});
      return 0;
    }
    return n;
  }

  /** 0702 (L8): one in-app notice per System Admin and module, the first time a module with registers has no permission grant. Notify only; grants nothing. A failure is logged and leaves the other steps alone. */
  private async noGrantNotices(): Promise<number> {
    if (!(await this.jobEnabled('module_no_grants'))) return 0;
    const n = await this.runs.run('module_no_grants', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT modules_no_grants_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('module no-grants notice failed');
      await this.syslog.write('error', 'module no-grants notice failed', {});
      return 0;
    }
    return n;
  }

  /** 0360 (A3): the expiry radar (permit valid to, lease expiry, billing conversion), in-app notices to the Matrix holders; lead times are the setting expiry.radar. */
  private async expiryRadar(): Promise<number> {
    if (!(await this.jobEnabled('expiry_radar'))) return 0;
    const n = await this.runs.run('expiry_radar', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT expiry_radar_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('expiry radar failed');
      await this.syslog.write('error', 'expiry radar failed', {});
      return 0;
    }
    return n;
  }

  /** 999611 (REL-24): nightly decommission scan; proposes disposal for assets past the age/condition/warranty/failure/cost rules in settings assets.decommission (off by default, job seeded inactive). */
  private async assetDecommission(): Promise<number> {
    if (!(await this.jobEnabled('asset_decommission'))) return 0;
    const n = await this.runs.run('asset_decommission', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT asset_decommission_tick() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('asset decommission scan failed');
      await this.syslog.write('error', 'asset decommission scan failed', {});
      return 0;
    }
    return n;
  }

  /** 999641: field assignment renewal/closure automation (warn period in Settings > field_assignments.lifecycle). */
  private async fieldAssignmentLifecycle(): Promise<number> {
    if (!(await this.jobEnabled('field_assignment_lifecycle'))) return 0;
    const n = await this.runs.run('field_assignment_lifecycle', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT field_assignment_lifecycle_tick() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('field assignment lifecycle failed');
      await this.syslog.write('error', 'field assignment lifecycle failed', {});
      return 0;
    }
    return n;
  }

  /** 1662: the daily retention sweep of the AI per-use audit; rows older than ai.config retention_days are deleted. Idempotent by nature. */
  private async aiRetention(): Promise<number> {
    if (!(await this.jobEnabled('ai_retention'))) return 0;
    const n = await this.runs.run('ai_retention', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT ai_retention_tick() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('ai retention sweep failed');
      await this.syslog.write('error', 'ai retention sweep failed', {});
      return 0;
    }
    return n;
  }

  /**
   * 12644 (ARCH46-44): the unified notifications retention tick, once a day with the daily job.
   * One policy for every channel (in-app, email, push/mobile, sms, chat are deliveries of the same
   * notification row): read rows archive after archive_after_days, archived rows purge after
   * purge_after_days, unread rows are never auto-deleted and legal-hold kinds are exempt; the
   * database door reads setting notifications.retention itself, audits the counts, and runs only
   * as the signed notifications_retention job (or a System Admin). Registry code
   * notifications_retention (Settings > Logs > Scheduler) pauses it like every tick; the setting's
   * own enabled flag is the second switch. Idempotent: a second run the same day archives and
   * purges nothing new. Never throws.
   */
  private async notificationsRetention(): Promise<{ archived: number; purged: number }> {
    if (!(await this.jobEnabled('notifications_retention'))) return { archived: 0, purged: 0 };
    let counts = { archived: 0, purged: 0 };
    const n = await this.runs.run('notifications_retention', async (tx) => {
      // ARCH46-44: migration 12644 seeds setting notifications.retention; the door reads it itself
      // (a deleted setting leaves the tick disabled, never a direct settings-table write here).
      const r = (await tx.$queryRaw<{ r: { archived?: number; purged?: number } }[]>`SELECT notifications_retention_tick() AS r`)[0]?.r;
      counts = { archived: Number(r?.archived ?? 0), purged: Number(r?.purged ?? 0) };
      return counts.archived + counts.purged;
    });
    if (n === null) {
      this.log.warn('notifications retention tick failed');
      await this.syslog.write('error', 'notifications retention tick failed', {});
      return { archived: 0, purged: 0 };
    }
    return counts;
  }

  /** 9734: the daily sweep of expired ask sessions (owner working memory, 24-hour expiry); the turns go with them. Idempotent by nature. */
  private async aiAskMemory(): Promise<number> {
    if (!(await this.jobEnabled('ai_ask_memory'))) return 0;
    const n = await this.runs.run('ai_ask_memory', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT ai_ask_memory_tick() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('ai ask memory sweep failed');
      await this.syslog.write('error', 'ai ask memory sweep failed', {});
      return 0;
    }
    return n;
  }

  /** 12234 (ISDP-09): daily visual-inspection tick - expire stale drafts, escalate pending once, purge by retention. Never decides a draft. */
  private async aiVisualRetention(): Promise<number> {
    if (!(await this.jobEnabled('ai_visual_retention'))) return 0;
    const n = await this.runs.run('ai_visual_retention', async (tx) => {
      const r = (await tx.$queryRaw<{ r: { expired?: number; escalated?: number; purged?: number } }[]>`SELECT ai_visual_tick() AS r`)[0]?.r;
      return Number(r?.expired ?? 0) + Number(r?.escalated ?? 0) + Number(r?.purged ?? 0);
    });
    if (n === null) {
      this.log.warn('ai visual retention sweep failed');
      await this.syslog.write('error', 'ai visual retention sweep failed', {});
      return 0;
    }
    return n;
  }

  /**
   * 9735 (ITEM-ASK-SEMANTIC-INDEX): the hourly ingestion of the semantic index, one tick per source kind. A tick is
   * inert while its source switch in ai.semantic is off (the registry row exists so Settings shows it like every tick;
   * the source switch is the real gate). At this head only the documents module exists; the other kinds' ticks are
   * no-ops until their modules land (the Connect M-chain). Chunk text is the same field set the AI reader would show a
   * fully-entitled reader, minus the masked fields of privacy.masked_fields (scope ai), with the redact[] list applied
   * before embedding. Every embedding call is an audited ai_calls row (feature semantic_index) under the job context.
   */
  private async semanticIngest(): Promise<number> {
    let total = 0;
    total += await this.semanticIngestDocuments();
    // messages / mail / calendar / dashboards: no backing module at this head; the doors are generic and ready.
    return total;
  }

  private async semanticIngestDocuments(): Promise<number> {
    if (!(await this.jobEnabled('ai_semantic_ingest_documents'))) return 0;
    // ai_cfg/ai_semantic_cfg/ai_semantic_mark require a signed session or job
    // context (CORE-05): the readiness pre-check runs inside this job's own
    // signed transaction, never on the bare pool connection.
    const ready = await this.db.client.$transaction(async (tx) => {
      await this.runs.context(tx, 'ai_semantic_ingest_documents');
      const cfgRows = await tx.$queryRaw<{ c: { features?: Record<string, boolean>; redact?: string[]; provider?: string; providers?: Record<string, { embeddings_model?: string }> } }[]>`SELECT ai_cfg() AS c`;
      const cfg = cfgRows[0]?.c;
      if (!cfg?.features?.semantic_index) return null;
      const semRows = await tx.$queryRaw<{ s: { sources?: Record<string, boolean>; chunk_chars?: number; chunk_overlap?: number } }[]>`SELECT ai_semantic_cfg() AS s`;
      const sem = semRows[0]?.s;
      if (!sem?.sources?.documents || (sem as { emergency_stop?: boolean }).emergency_stop) return null;
      if (!(cfg.providers?.[cfg.provider ?? 'local']?.embeddings_model)) {
        await tx.$executeRaw`SELECT ai_semantic_mark('document'::text, 'not_configured'::text, ${null}::int, ${null}::timestamptz)`;
        return null;
      }
      return { cfg, sem };
    });
    if (!ready) return 0;
    const { cfg, sem } = ready;
    const chunkChars = sem.chunk_chars ?? 1200;
    const overlap = sem.chunk_overlap ?? 120;
    const n = await this.runs.run('ai_semantic_ingest_documents', async (tx) => {
      const st = (await tx.$queryRaw<{ s: { sources?: Record<string, { last_seen_at?: string | null }> } }[]>`SELECT ai_semantic_status() AS s`)[0]?.s;
      const wm = st?.sources?.document?.last_seen_at ? new Date(st.sources.document.last_seen_at) : new Date(0);
      const maskedRows = await tx.$queryRaw<{ m: string[] }[]>`SELECT masked_fields_for('ai'::text) AS m`;
      const masked = new Set(maskedRows[0]?.m ?? []);
      const docs = await tx.$queryRaw<
        { id: string; original_name: string; doc_type: string; code: string; status: string; version: number; mime_type: string; size_bytes: bigint | number; uploaded_at: Date; approved_date: Date | null; valid_to: Date | null; site_code: string | null; site_id: string | null }[]
      >`SELECT f.id::text, f.original_name, dt.name_en AS doc_type, dt.code, sl.status::text, f.version,
                f.mime_type, f.size_bytes, f.uploaded_at, f.approved_date, sl.valid_to, s.site_code, sl.site_id::text
           FROM document_files f
           JOIN document_slots sl ON sl.id = f.slot_id
           JOIN document_types dt ON dt.id = sl.doc_type_id
           LEFT JOIN sites s ON s.id = sl.site_id
          WHERE f.is_current AND f.withdrawn_at IS NULL AND f.uploaded_at > ${wm}
          ORDER BY f.uploaded_at ASC
          LIMIT 50`;
      let upserted = 0;
      let seen = wm;
      for (const d of docs) {
        const all: [string, string | number | null][] = [
          ['original_name', d.original_name], ['doc_type', d.doc_type], ['doc_type_code', d.code], ['status', d.status],
          ['version', d.version], ['mime_type', d.mime_type], ['size_bytes', Number(d.size_bytes)],
          ['uploaded_at', d.uploaded_at.toISOString()], ['approved_date', d.approved_date ? d.approved_date.toISOString().slice(0, 10) : null],
          ['valid_to', d.valid_to ? d.valid_to.toISOString().slice(0, 10) : null], ['site_code', d.site_code],
        ];
        const text = redactText(all.filter(([code]) => !masked.has(code)).map(([code, v]) => `${code}: ${v ?? ''}`).join('\n'), cfg.redact ?? []);
        const chunks: string[] = [];
        for (let at = 0; at < text.length; at += chunkChars - overlap) chunks.push(text.slice(at, at + chunkChars));
        const rows: { source_kind: string; source_id: string; chunk_seq: number; content: string; embedding: string; region_id: string | null; source_updated_at: string }[] = [];
        for (let i = 0; i < chunks.length; i++) {
          const vector = await this.ai.runEmbeddings(chunks[i]!);
          rows.push({ source_kind: 'document', source_id: d.id, chunk_seq: i, content: chunks[i]!, embedding: `[${vector.join(',')}]`, region_id: d.site_id, source_updated_at: d.uploaded_at.toISOString() });
        }
        for (let at = 0; at < rows.length; at += 500) {
          upserted += Number((await tx.$queryRaw<{ n: number }[]>`SELECT ai_semantic_upsert(${JSON.stringify(rows.slice(at, at + 500))}::jsonb) AS n`)[0]?.n ?? 0);
        }
        if (d.uploaded_at > seen) seen = d.uploaded_at;
      }
      const after = (await tx.$queryRaw<{ s: { sources?: Record<string, { indexed_count?: number }> } }[]>`SELECT ai_semantic_status() AS s`)[0]?.s;
      await tx.$executeRaw`SELECT ai_semantic_mark('document'::text, 'ok'::text, ${after?.sources?.document?.indexed_count ?? 0}::int, ${seen.toISOString()}::timestamptz)`;
      return upserted;
    });
    if (n === null) {
      this.log.warn('ai semantic documents ingestion failed');
      await this.syslog.write('error', 'ai semantic documents ingestion failed', {});
      return 0;
    }
    return n;
  }

  /** 9735: the daily tombstone sweep: chunks whose source vanished are forgotten (documents only at this head). */
  private async semanticTombstones(): Promise<number> {
    if (!(await this.jobEnabled('ai_semantic_tombstones'))) return 0;
    const n = await this.runs.run('ai_semantic_tombstones', async (tx) => {
      const ids = await tx.$queryRaw<{ id: string }[]>`SELECT ai_semantic_indexed_ids('document'::text) AS id`;
      let gone = 0;
      for (const { id } of ids) {
        const alive = await tx.$queryRaw<{ ok: boolean }[]>`SELECT EXISTS (SELECT 1 FROM document_files f WHERE f.id = ${id}::uuid AND f.is_current AND f.withdrawn_at IS NULL) AS ok`;
        if (!alive[0]?.ok) gone += Number((await tx.$queryRaw<{ n: number }[]>`SELECT ai_semantic_forget('document'::text, ${id}::text) AS n`)[0]?.n ?? 0);
      }
      return gone;
    });
    if (n === null) {
      this.log.warn('ai semantic tombstone sweep failed');
      await this.syslog.write('error', 'ai semantic tombstone sweep failed', {});
      return 0;
    }
    return n;
  }

  /** 0367 (P3): in-app notice to the entry holders when a register template gets a new version; the setting is templates.change_notice. */
  private async templateChanges(): Promise<number> {
    if (!(await this.jobEnabled('template_change_notice'))) return 0;
    const n = await this.runs.run('template_change_notice', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT template_change_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('template change notice failed');
      await this.syslog.write('error', 'template change notice failed', {});
      return 0;
    }
    return n;
  }

  /** 10870: overdue commercial checklist steps tell their owner (or the System Admins when unowned); the setting client.commercial_checklist gates it in the database, off by default. */
  private async checklistOverdue(): Promise<number> {
    if (!(await this.jobEnabled('client_setup_overdue'))) return 0;
    const n = await this.runs.run('client_setup_overdue', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT client_setup_checklist_overdue_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('client setup overdue notice failed');
      await this.syslog.write('error', 'client setup overdue notice failed', {});
      return 0;
    }
    return n;
  }

  /** 0362 (A9): the daily approval digest, in-app notices to the Matrix holders of what waits at their level; stale days are the setting approvals.digest. */
  private async approvalDigest(): Promise<number> {
    if (!(await this.jobEnabled('approval_digest'))) return 0;
    const n = await this.runs.run('approval_digest', async (tx) => Number((await tx.$queryRaw<{ n: number }[]>`SELECT approval_digest_notify() AS n`)[0]?.n ?? 0));
    if (n === null) {
      this.log.warn('approval digest failed');
      await this.syslog.write('error', 'approval digest failed', {});
      return 0;
    }
    return n;
  }

  private async timeZone(): Promise<string> {
    try {
      const r = await this.db.client.$queryRaw<{ tz: string | null }[]>`SELECT calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb) #>> '{}' AS tz`;
      const tz = r[0]?.tz ?? JOB_TIME_ZONE;
      new Intl.DateTimeFormat('en-CA', { timeZone: tz });   // throws for an unknown zone
      return tz;
    } catch {
      return JOB_TIME_ZONE;
    }
  }

  private async scheduleNext(): Promise<void> {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    const at = nextRunAt(new Date(), await this.timeZone(), jobHour('daily'));
    this.nextRun = at;
    this.timer = setTimeout(() => {
      void this.runScheduled().finally(() => this.scheduleNext());
    }, Math.max(1_000, at.getTime() - Date.now()));
    this.timer.unref();
  }
}
