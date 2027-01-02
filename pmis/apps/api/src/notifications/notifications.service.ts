import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeTypedCursor, encodeCursor, parseLimit } from '../common/cursor';
import { ProblemException, problems } from '../common/problem';
import { TS_TEXT, boolParam, oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { parseIfMatch } from '../common/etag';
import { StepUpService } from '../auth/step-up.service';
import {
  fatigueState, planConflictResolution, scoreAndCollapse, withIntelligenceDefaults,
  type IntelligenceItem, type NotificationIntelligenceSettings,
} from './notification-intelligence';
import { NotificationCenterService } from './notification-center.service';
import {
  planCommunications, pmiCommunicationsSettings, COMMUNICATION_ROLES, type PmiCommunicationsSettings,
} from './pmi-communications.rules';
import {
  assessInitiationCommunicationsPlan, buildInitiationCommunicationsAiDraft,
  planInitiationDispatch, transitionInitiationCommunicationsAiDraft,
  effectiveInitiationCommunicationsSettings, validateInitiationCommunicationsSettings,
  INITIATION_COMMUNICATIONS_PERMISSIONS,
  INITIATION_COMMUNICATION_EVENTS,
} from './initiation-communications.rules';

/** The kinds the contract lists; any other kind written by the database is shown as `system`. */
const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
const KINDS = new Set([
  'task_assigned', 'task_returned', 'task_approved', 'approval_due', 'reassigned', 'absence_alert', 'idle_task_alert', 'no_holder', 'holiday_tentative',
  'delegation', 'mfa_exemption', 'template_updated', 'import_batch', 'system', 'mention', 'task_rejected', 'no_eligible_holder', 'register_assigned', 'report_source_critical', 'report_certification_expiring',
  'register_rejected', 'gate_closed_again', 'sla_negative_duration', 'followed_change', 'email_change_requested', 'email_change_decided', 'security_alert',
  'levels_converted', 'permit_transferred', 'site_region_moved', 'assignment_request', 'data_reset_request', 'triage_decision', 'alert_rule', 'report_embed_limit_reached', 'report_embed_locked',
]);

const weightMap = z.record(z.string().min(1).max(80), z.number().int().min(-100).max(100));
const intelligenceSettingsBody = z.object({
  enabled: z.boolean(),
  fatigue_cap_per_day: z.number().int().min(1).max(10000),
  collapse_window_minutes: z.number().int().min(1).max(10080),
  urgent_score_floor: z.number().int().min(0).max(100),
  kind_weights: z.record(z.string().min(1).max(80), z.number().int().min(0).max(100)),
  role_weights: weightMap.optional(),
  deadline_window_hours: z.number().int().min(1).max(8760).optional(),
  deadline_boost: z.number().int().min(0).max(100).optional(),
  fatigue_cap_by_role: z.record(z.string().min(1).max(80), z.number().int().min(1).max(10000)).optional(),
  smart_send_time_enabled: z.boolean().optional(),
  quiet_start_hour: z.number().int().min(0).max(23).optional(),
  quiet_end_hour: z.number().int().min(0).max(23).optional(),
  send_step_minutes: z.number().int().min(1).max(1440).optional(),
  max_defer_hours: z.number().int().min(0).max(168).optional(),
  conflict_notify_owner: z.boolean().optional(),
  conflict_dedupe_window_hours: z.number().int().min(1).max(720).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const conflictResolutionBody = z.object({
  mirror_preview: z.record(z.string(), z.unknown()).optional(),
  record_ref: z.string().trim().min(1).max(200),
  owner_user_id: uuidSchema,
  server_version: z.number().int().min(0),
  base_version: z.number().int().min(0),
  fields: z.array(z.object({
    field: z.string().trim().min(1).max(120),
    choice: z.enum(['mine', 'theirs', 'merge']),
    attachment: z.boolean().optional(),
  }).strict()).min(1).max(200),
  recovered_fields: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  keep_both: z.boolean().optional(),
  link: z.string().trim().max(500).nullable().optional(),
}).strict();

const snoozeSchema = z
  .object({ until: z.union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()]) })
  .strict();

interface Row {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  task_id: string | null;
  link: string | null;
  created_at: Date;
  read_at: Date | null;
  snoozed_until: Date | null;
  ts?: string;
}

export interface NotificationDto {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  entity_type: string | null;
  entity_id: string | null;
  type_code: null;
  link: string | null;
  created_at: Date;
  read_at: Date | null;
  snoozed_until: Date | null;
}

const COLS = Prisma.sql`n.id::text AS id, n.kind, n.title, n.body, n.task_id::text AS task_id, n.link, n.created_at, n.read_at, n.snoozed_until`;

function dto(r: Row): NotificationDto {
  return {
    id: r.id,
    kind: KINDS.has(r.kind) ? r.kind : 'system',
    title: r.title,
    body: r.body,
    entity_type: r.task_id ? 'task' : null,
    entity_id: r.task_id,
    type_code: null,
    link: r.link,
    created_at: r.created_at,
    read_at: r.read_at,
    snoozed_until: r.snoozed_until,
  };
}

/**
 * X1: the inbox. Row-level security limits every statement to the caller's own rows; the explicit user_id filter repeats it.
 * A notification that points at a task or a register record (region_id, module_key, filled by the database when it is written) is shown only while the caller
 * can still read that module in that region: a region or module taken away later hides it, its count and its title. Every change is audited (one audit row per call).
 */
const stakeholderSchema = z.object({
  id: z.string().trim().min(1).max(200),
  group: z.string().trim().min(1).max(120),
  influence: z.number().min(0).max(5).nullable(),
  interest: z.number().min(0).max(5).nullable(),
  channels: z.array(z.string().max(40)).max(8).optional(),
  language: z.enum(['ar', 'en']).optional(),
  owner_id: z.string().max(200).optional(),
  last_contact_at: z.string().datetime({ offset: true }).nullable().optional(),
  sent_today: z.number().int().min(0).max(10000).optional(),
}).strict();

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly stepUp: StepUpService,
    @Optional() private readonly center?: NotificationCenterService) {}

  /**
   * The notifications of `me` that the caller may still see (personal ones have no module):
   * module right AND region AND project scope (12312) -- a notice pointing at a project
   * outside the caller's (module, view) project filter is absent from the list, the unread
   * count and every change door alike, so an excluded project leaks neither title nor link.
   * A notice with no project_id is personal/global and stays visible as before.
   */
  private async visible(me: string): Promise<Prisma.Sql> {
    const mods = await this.db.tx.$queryRaw<{ m: string }[]>(Prisma.sql`SELECT DISTINCT n.module_key AS m FROM notifications n WHERE n.user_id = ${me}::uuid AND n.module_key IS NOT NULL`);
    // NULL project_id alone is personal/global (12312): a notice carrying a project but
    // no module is not personal and stays hidden from everyone but the System Admin,
    // whose project filter is unrestricted for every module below.
    const admin = await this.access.isSystemAdmin();
    const parts: Prisma.Sql[] = [admin ? Prisma.sql`n.module_key IS NULL` : Prisma.sql`(n.module_key IS NULL AND n.project_id IS NULL)`];
    for (const { m } of mods) {
      const regs = await this.access.regions(m, 'view');
      if (regs !== null && regs.length === 0) continue;
      const projs = await this.access.projects(m, 'view');
      const region = regs === null ? Prisma.sql`true` : Prisma.sql`(n.region_id IS NULL OR n.region_id = ANY(${regs}::int[]))`;
      const project = projs === null ? Prisma.sql`true` : Prisma.sql`(n.project_id IS NULL OR n.project_id = ANY(${projs}::uuid[]))`;
      parts.push(Prisma.sql`(n.module_key = ${m} AND ${region} AND ${project})`);
    }
    return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
  }

  async list(auth: AuthContext, q: Record<string, unknown>) {
    const limit = parseLimit(oneParam(q, 'limit'));
    const cursor = decodeTypedCursor(oneParam(q, 'cursor'), ['ts', 'uuid']);
    const unreadOnly = boolParam(q, 'unread_only') === true;
    const snoozed = oneParam(q, 'snoozed') ?? 'hide';
    if (!['hide', 'only', 'include'].includes(snoozed)) throw problems.validation([{ path: '/snoozed', code: 'invalid', message: 'snoozed is hide, only or include.' }]);
    const kind = oneParam(q, 'kind');
    if (kind && !KINDS.has(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'Unknown notification kind.' }]);
    const me = auth.user.id;
    const seen = await this.visible(me);
    const conds: Prisma.Sql[] = [Prisma.sql`n.user_id = ${me}::uuid`, Prisma.sql`n.channel = 'in_app'`, seen];
    if (unreadOnly) conds.push(Prisma.sql`n.read_at IS NULL`);
    if (snoozed === 'hide') conds.push(Prisma.sql`(n.snoozed_until IS NULL OR n.snoozed_until <= now())`);
    if (snoozed === 'only') conds.push(Prisma.sql`n.snoozed_until > now()`);
    if (kind) conds.push(Prisma.sql`n.kind = ${kind}`);
    if (cursor) conds.push(Prisma.sql`(n.created_at, n.id) < (${cursor[0] as string}::timestamptz, ${cursor[1] as string}::uuid)`);
    const rows = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`
      SELECT ${COLS}, ${Prisma.raw(TS_TEXT('n.created_at'))} AS ts FROM notifications n WHERE ${Prisma.join(conds, ' AND ')}
      ORDER BY n.created_at DESC, n.id DESC LIMIT ${limit + 1}`);
    const unread = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM notifications n WHERE n.user_id = ${me}::uuid AND n.channel = 'in_app' AND n.read_at IS NULL AND (n.snoozed_until IS NULL OR n.snoozed_until <= now()) AND ${seen}`);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(dto),
      page: { limit, next_cursor: rows.length > limit && last?.ts ? encodeCursor([last.ts, last.id]) : null },
      unread_count: Number(unread[0]?.n ?? 0),
    };
  }

  private async audit(auth: AuthContext, action: string, id: string | null, before: unknown, after: unknown): Promise<void> {
    void auth;
    await this.db.tx.$queryRaw(Prisma.sql`SELECT log_audit_write(${action}::text, 'notification', ${id}::text, ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb, NULL)`);
  }

  private async change(auth: AuthContext, id: string, action: string, set: Prisma.Sql): Promise<NotificationDto> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const seen = await this.visible(auth.user.id);
    const old = await this.db.tx.$queryRaw<Row[]>(Prisma.sql`SELECT ${COLS} FROM notifications n WHERE n.id = ${id}::uuid AND n.user_id = ${auth.user.id}::uuid AND n.channel = 'in_app' AND ${seen}`);
    if (!old[0]) throw problems.notFound('The notification does not exist.');
    await this.db.tx.$executeRaw(Prisma.sql`UPDATE notifications SET ${set} WHERE id = ${id}::uuid AND user_id = ${auth.user.id}::uuid`);
    const row = (await this.db.tx.$queryRaw<Row[]>(Prisma.sql`SELECT ${COLS} FROM notifications n WHERE n.id = ${id}::uuid`))[0] as Row;
    await this.audit(auth, action, id, { read_at: old[0].read_at, snoozed_until: old[0].snoozed_until }, { read_at: row.read_at, snoozed_until: row.snoozed_until });
    return dto(row);
  }

  read(auth: AuthContext, id: string): Promise<NotificationDto> {
    return this.change(auth, id, 'notification_read', Prisma.sql`read_at = coalesce(read_at, now())`);
  }

  unread(auth: AuthContext, id: string): Promise<NotificationDto> {
    return this.change(auth, id, 'notification_unread', Prisma.sql`read_at = NULL`);
  }

  async snooze(auth: AuthContext, id: string, raw: unknown): Promise<NotificationDto> {
    const b = parse(snoozeSchema, raw);
    if (b.until === null) return this.change(auth, id, 'notification_snooze', Prisma.sql`snoozed_until = NULL`);
    // A plain date means the start of that day in Tripoli time; it must be in the future and within a year.
    const at = /^\d{4}-\d{2}-\d{2}$/.test(b.until) ? Prisma.sql`(${b.until}::date)::timestamp AT TIME ZONE 'Africa/Tripoli'` : Prisma.sql`${b.until}::timestamptz`;
    const ok = await this.db.tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT (${at} > now() AND ${at} <= now() + interval '1 year') AS ok`);
    if (!ok[0]?.ok) throw new ProblemException(422, 'validation_failed', { detail: 'The snooze date must be in the future and within one year.', errors: [{ path: '/until', code: 'invalid', message: 'Choose a later date, within one year.' }] });
    return this.change(auth, id, 'notification_snooze', Prisma.sql`snoozed_until = ${at}`);
  }

  /**
   * Notification intelligence (migration 11730): settings from the definer
   * door plus, while enabled, the caller's own visible inbox scored,
   * collapsed and explained by the one rules module, with the fatigue state.
   * While off, no scoring is applied and items/fatigue answer empty/null.
   */
  async intelligenceState(auth: AuthContext): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT notification_intelligence_state() AS j`);
    const raw = rows[0]!.j as unknown as Partial<NotificationIntelligenceSettings> & { version: number; can_edit: boolean };
    const state = { ...withIntelligenceDefaults(raw), version: raw.version, can_edit: raw.can_edit };
    if (!state.enabled) return { ...state, items: [], fatigue: null };
    const seen = await this.visible(auth.user.id);
    const role = auth.state.isAdmin ? 'admin' : 'member';
    const inbox = await this.db.tx.$queryRaw<(Row & { deadline_at: Date | null })[]>(Prisma.sql`
      SELECT ${COLS}, coalesce(ti.due_date, ti.sla_target_date, ti.planned_date)::timestamptz AS deadline_at
      FROM notifications n LEFT JOIN task_instances ti ON ti.id = n.task_id
      WHERE n.user_id = ${auth.user.id}::uuid AND n.channel = 'in_app'
        AND (n.snoozed_until IS NULL OR n.snoozed_until <= now()) AND ${seen}
      ORDER BY n.created_at DESC, n.id DESC LIMIT 500`);
    const items: IntelligenceItem[] = inbox.map((r) => ({
      id: r.id, kind: KINDS.has(r.kind) ? r.kind : 'system', title: r.title, link: r.link,
      created_at: new Date(r.created_at).toISOString(),
      read_at: r.read_at ? new Date(r.read_at).toISOString() : null,
      deadline_at: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
      recipient_role: role,
    }));
    const now = new Date();
    return { ...state, items: scoreAndCollapse(items, state, now), fatigue: fatigueState(items, state, now, role) };
  }

  async setIntelligenceSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const { reason, ...partial } = parse(intelligenceSettingsBody, raw);
    const body = withIntelligenceDefaults(partial);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    await this.db.tx.$queryRaw(Prisma.sql`
      SELECT admin_set_notification_intelligence(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS j`);
    return this.intelligenceState(auth);
  }

  /**
   * Offline conflict resolution (PLATREV-29 residual, migration 12086): the
   * field choices are planned by the one rules module (explicit
   * mine/theirs/merge, attachments keep both, server-version guard, no
   * silent overwrite), then the definer door audits the resolution and, when
   * the stored settings allow it, notifies the record owner through the one
   * centralized notifications unit with a dedupe window.
   */
  async conflictResolution(auth: AuthContext, raw: unknown): Promise<unknown> {
    const body = parse(conflictResolutionBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT notification_intelligence_state() AS j`);
    const settings = withIntelligenceDefaults(rows[0]!.j as Partial<NotificationIntelligenceSettings>);
    const plan = planConflictResolution(body, settings);
    if (!plan.ok) {
      throw problems.validation(plan.unresolved.map((f) => ({
        path: '/fields', code: 'invalid',
        message: `Conflict field ${f} has no explicit resolution; nothing was overwritten.`,
      })));
    }
    const out = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT conflict_resolution_notify(${JSON.stringify({
        ...body, audit: plan.audit, notify_owner: plan.notify_owner, dedupe_key: plan.dedupe_key,
        dedupe_window_hours: settings.conflict_dedupe_window_hours, actor: auth.user.id,
      })}::jsonb) AS j`);
    const mp = body.mirror_preview ?? {};
    return { ...out[0]!.j, explain: plan.explain, dedupe_key: plan.dedupe_key,
      mirror_preview: body.mirror_preview ? {
        transitionInitiationCommunicationsAiDraft: 'transitionInitiationCommunicationsAiDraft' in mp ? mirrorOk(transitionInitiationCommunicationsAiDraft(...(mp.transitionInitiationCommunicationsAiDraft as Parameters<typeof transitionInitiationCommunicationsAiDraft>))) : null,
        planInitiationDispatch: 'planInitiationDispatch' in mp ? mirrorOk(planInitiationDispatch(...(mp.planInitiationDispatch as Parameters<typeof planInitiationDispatch>))) : null,
      } : null };
  }

  /** PMI/PRINCE2 communications settings (12112): off by default. */
  async pmiCommunicationsCfg(): Promise<PmiCommunicationsSettings> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
        Prisma.sql`SELECT notifications_pmi_communications_state() AS j`);
      return pmiCommunicationsSettings(rows[0]?.j);
    } catch { return pmiCommunicationsSettings(null); }
  }
  async pmiCommunicationsState(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT notifications_pmi_communications_state() AS j`);
    return rows[0]!.j;
  }
  async savePmiCommunicationsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<unknown> {
    const quadrant = z.enum(['manage_closely', 'keep_satisfied', 'keep_informed', 'monitor']);
    const b = parse(z.object({
      enabled: z.boolean(),
      channels: z.array(z.string().max(40)).min(1).max(8),
      cadence_days: z.object({
        manage_closely: z.number().int().min(1).max(365), keep_satisfied: z.number().int().min(1).max(365),
        keep_informed: z.number().int().min(1).max(365), monitor: z.number().int().min(1).max(365),
      }).strict(),
      ack_required_quadrants: z.array(quadrant).max(4),
      escalation_sla_hours: z.number().int().min(1).max(720),
      quiet_hours_respected: z.boolean(),
      fatigue_cap_per_day: z.number().int().min(1).max(1000),
      connect_thread_enabled: z.boolean(),
      ask_context_enabled: z.boolean(),
      mobile_enabled: z.boolean(),
      initiation: z.object({
        enabled: z.boolean(), plan_required: z.boolean(),
        min_stakeholders: z.number().int().min(0).max(1000),
        require_stakeholder_owner: z.boolean(), require_manage_closely_ack: z.boolean(),
        ai_draft_enabled: z.boolean(), notify_on_blocked: z.boolean(),
      }).strict().optional(),
      reason: z.string().trim().min(3).max(1000),
    }).strict(), raw);
    if (b.initiation) {
      const initiationErrors = validateInitiationCommunicationsSettings(b.initiation);
      if (initiationErrors.length) {
        throw new ProblemException(422, 'validation_failed',
          { detail: `Initiation communications settings refused: ${initiationErrors.join(', ')}` });
      }
    }
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, ...cfg } = b;
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_set_notifications_pmi_communications(${JSON.stringify(cfg)}::jsonb, ${reason}::text, ${etag}::int) AS j`);
    return rows[0]!.j;
  }

  /**
   * Plan (dry) or dispatch one PMI/PRINCE2 communication event. Planning
   * never sends. Dispatch sends only the planned `send` in-app messages
   * through the one centralized notifications unit (NotificationCenter
   * emit -> notify()), so policy, quiet hours and personal layers govern
   * them exactly as every other notice; other channels stay with their
   * existing transports and are reported, not re-implemented.
   */
  async pmiCommunications(auth: AuthContext, raw: unknown, dispatch: boolean): Promise<unknown> {
    const b = parse(z.object({
      event: z.object({
        root_event_id: z.string().trim().min(1).max(200),
        kind: z.enum(['checkpoint', 'exception', 'highlight', 'decision', 'stage_gate', 'engagement_review', 'initiation']),
        project_ref: z.string().trim().min(1).max(120),
        period: z.string().trim().min(1).max(60),
        source_ref: z.string().trim().min(1).max(300),
        decision_ref: z.string().trim().max(200).optional(),
        critical: z.boolean().optional(),
        elapsed_hours: z.number().min(0).max(100000).optional(),
        sent_keys: z.array(z.string().max(400)).max(2000).optional(),
        acknowledged_ids: z.array(z.string().max(200)).max(2000).optional(),
      }).strict(),
      stakeholders: z.array(stakeholderSchema).min(1).max(1000),
      title: z.string().trim().max(300).optional(),
      body: z.string().trim().max(4000).optional(),
      link: z.string().trim().max(500).optional(),
      entity_id: uuidSchema.optional(),
      idempotency_key: z.string().trim().min(1).max(200).optional(),
    }).strict(), raw);
    if (b.link && !b.link.startsWith('/')) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The notification link must be an internal path.' });
    }
    const cfg = await this.pmiCommunicationsCfg();
    const plan = planCommunications(cfg, b.event, b.stakeholders, new Date());
    if (!dispatch) return { dry_run: true, ...plan };
    await this.access.requireAdmin('settings', 'edit');
    if (!b.idempotency_key) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Dispatch requires an idempotency_key (one event, one message, never a duplicate).' });
    }
    if (!b.entity_id) {
      throw new ProblemException(422, 'validation_failed', { detail: 'Dispatch requires the project entity_id the notice belongs to.' });
    }
    if (plan.problems.length) {
      throw new ProblemException(422, 'validation_failed', { detail: `Dispatch refused: ${plan.problems.join(', ')}` });
    }
    if (!this.center) throw new ProblemException(503, 'service_unavailable', { detail: 'The centralized notifications unit is not available.' });
    const recipients = [...new Set(plan.messages
      .filter((m) => m.decision === 'send' && m.channel === 'in_app')
      .map((m) => m.stakeholder_id)
      .filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
    let written = 0;
    if (recipients.length && b.entity_id) {
      written = await this.center.emit({
        event: `pmi_${b.event.kind}`, entity: 'project', entity_id: b.entity_id,
        recipients, title: b.title ?? `PMI ${b.event.kind} — ${b.event.project_ref}`,
        body: b.body ?? b.event.source_ref, link: b.link ?? null,
      });
    }
    await this.audit(auth, 'pmi_communications_dispatch', b.entity_id ?? null, null,
      { root_event_id: b.event.root_event_id, idempotency_key: b.idempotency_key,
        dedupe_keys: plan.messages.map((m) => m.dedupe_key), summary: plan.summary, written });
    return { dry_run: false, ...plan, written, recipients: recipients.length,
      idempotency_key: b.idempotency_key };
  }

  /**
   * INIT-04 initiation Communications/Stakeholder plan assessment (dry):
   * stakeholders by reference, role audiences, channels inside the stored
   * settings, declared initiation events, PMO/Dashboard projection and
   * one-event/one-trigger/one-message/one-audit/idempotency triggers.
   * Nothing is sent here; dispatch stays with the centralized unit and
   * an AI draft is never official or sent before authorised approval.
   */
  async initiationCommunicationsAssess(auth: AuthContext, raw: unknown): Promise<unknown> {
    const b = parse(z.object({
      project_ref: z.string().trim().min(1).max(120),
      initiation_card_ref: z.string().trim().min(1).max(200),
      plc_stage_ref: z.string().trim().max(200).nullable().optional(),
      plc_gate_ref: z.string().trim().max(200).nullable().optional(),
      plan_owner_id: z.string().trim().max(200).nullable().optional(),
      stakeholders: z.array(stakeholderSchema).max(1000),
      channels: z.array(z.string().trim().min(1).max(40)).max(8),
      events: z.array(z.enum(INITIATION_COMMUNICATION_EVENTS)).max(8),
      audiences: z.array(z.object({
        role: z.enum(COMMUNICATION_ROLES),
        user_ids: z.array(z.string().trim().min(1).max(200)).max(200),
        lead_user_id: z.string().trim().max(200).nullable().optional(),
        deputy_user_id: z.string().trim().max(200).nullable().optional(),
        lead_available: z.boolean().optional(),
      }).strict()).max(20).optional(),
      pmo_mode: z.enum(['controlling', 'directive']).optional(),
      directive_activated_by_admin: z.boolean().optional(),
    }).strict(), raw);
    const regions = await this.access.regions('dashboard', 'view');
    if (regions !== null && regions.length === 0) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The initiation communications plan needs dashboard view scope.' });
    }
    void auth;
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT notifications_pmi_communications_state() AS j`).catch(() => []);
    const stored = (rows[0]?.j ?? {}) as Record<string, unknown>;
    const verdict = assessInitiationCommunicationsPlan(
      { ...b, plc_stage_ref: b.plc_stage_ref ?? null, plc_gate_ref: b.plc_gate_ref ?? null,
        plan_owner_id: b.plan_owner_id ?? null },
      effectiveInitiationCommunicationsSettings(stored.initiation),
      pmiCommunicationsSettings(stored),
    );
    return { dry_run: true, official: false, ...verdict };
  }

  /** INIT-AI persisted (12224): governed communications draft saved in
   * the one initiation draft store, under the caller's dashboard scope
   * and the stored initiation.ai_draft_enabled switch. Draft only:
   * approval is a separate human door; dispatch stays centralized. */
  async initiationCommunicationsDraftCreate(auth: AuthContext, raw: unknown): Promise<unknown> {
    const regions = await this.access.regions('dashboard', 'view');
    if (regions !== null && regions.length === 0) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The initiation communications draft needs dashboard view scope.' });
    }
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT notifications_pmi_communications_state() AS j`).catch(() => []);
    const stored = (rows[0]?.j ?? {}) as Record<string, unknown>;
    const settings = effectiveInitiationCommunicationsSettings(stored.initiation);
    let draft: Record<string, unknown>;
    try {
      draft = buildInitiationCommunicationsAiDraft({
        ...((raw ?? {}) as Record<string, unknown>), proposed_by: auth.user.id,
        settings: { ai_draft_enabled: settings.ai_draft_enabled } } as never) as unknown as Record<string, unknown>;
    } catch (e) {
      throw new ProblemException(422, 'validation_failed', {
        detail: e instanceof Error ? e.message : 'AI draft refused.' });
    }
    const payload = { ...draft, surface_link: '/settings/notifications' };
    const saved = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT initiation_draft_save('communications', ${JSON.stringify(payload)}::jsonb) AS j`);
    return { preview_only: false, writes: true, draft: saved[0]!.j,
      permissions: INITIATION_COMMUNICATIONS_PERMISSIONS,
      review_roles: ['pmo_controlling', 'senior_user', 'assurance'],
      approve_roles: ['executive_sponsor', 'steering_board', 'senior_user'],
      forbidden_ai_actions: ['approve', 'submit', 'send', 'activate', 'dispatch'],
      caller_scope: { user_id: auth.user.id, regions: regions ?? 'all' } };
  }
  async initiationCommunicationsDraftList(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    const regions = await this.access.regions('dashboard', 'view');
    if (regions !== null && regions.length === 0) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Initiation drafts need dashboard view scope.' });
    }
    void auth;
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT initiation_draft_list('communications',
        ${typeof q.initiation_card_ref === 'string' ? q.initiation_card_ref : null}::text,
        ${typeof q.status === 'string' ? q.status : null}::text) AS j`);
    return rows[0]!.j;
  }
  async initiationCommunicationsDraftGet(id: string): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT initiation_draft_get(${id}::uuid) AS j`);
    return rows[0]!.j;
  }
  async initiationCommunicationsDraftTransition(id: string, raw: unknown): Promise<unknown> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = (raw ?? {}) as Record<string, unknown>;
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT initiation_draft_transition(${id}::uuid, ${String(b.action ?? '')}::text,
        ${typeof b.current_version === 'number' ? b.current_version : null}::int,
        ${typeof b.reason === 'string' ? b.reason : null}::text) AS j`);
    return rows[0]!.j;
  }

  async readAll(auth: AuthContext): Promise<void> {
    const seen = await this.visible(auth.user.id);
    const n = await this.db.tx.$executeRaw(Prisma.sql`UPDATE notifications n SET read_at = now()
      WHERE n.user_id = ${auth.user.id}::uuid AND n.channel = 'in_app' AND n.read_at IS NULL AND (n.snoozed_until IS NULL OR n.snoozed_until <= now()) AND ${seen}`);
    if (n > 0) await this.audit(auth, 'notification_read_all', null, null, { count: n });
  }
}
