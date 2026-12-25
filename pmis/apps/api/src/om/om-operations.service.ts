import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { RegistersService } from "../registers/registers.service";
import {
  OM_AI_CAN_EXECUTE, OM_PRIORITY_WO, OM_WORK_TYPE_WO, omOperationsSettings,
} from "./om-operations.rules";
import {
  omFaultSchema, omNocEventSchema, omOncallSchema, omPmPlanSchema,
  omRunbookSchema, omSkillSchema, omTransitionSchema,
} from "./om-operations.schema";

/**
 * O&M operations (migration 999724, carrier 5/8). The work stays a
 * corrective_work_orders register record created through the register's own
 * create path as the caller (its rights, region rules, approval and audit
 * apply unchanged); om_ops_* database doors keep only the operational
 * envelope (ticket/SLA/dispatch/pause/PM due/NOC/on-call evidence) under
 * FORCE RLS and the caller's custody scope. AI can_execute is hard false:
 * no endpoint here is callable by AI/Ask to execute anything.
 */
@Injectable()
export class OmOperationsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
  ) {}

  private async settings() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_settings() AS j`;
    return omOperationsSettings(r[0]?.j);
  }

  private async requireEnabled() {
    const s = await this.settings();
    if (!s.enabled) {
      throw new ProblemException(409, "invalid_transition", {
        detail: "O&M operations are switched off in Settings (om.operations).",
      });
    }
    return s;
  }

  private async door(fn: string, body: unknown) {
    const j = JSON.stringify(body);
    const q = {
      om_ops_ticket_create: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_ticket_create(${j}::jsonb) AS j`,
      om_ops_ticket_transition: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_ticket_transition(${j}::jsonb) AS j`,
      om_ops_pm_plan_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_pm_plan_save(${j}::jsonb) AS j`,
      om_ops_pm_plan_due: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_pm_plan_due(${j}::jsonb) AS j`,
      om_ops_pm_generate: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_pm_generate(${j}::jsonb) AS j`,
      om_ops_noc_ingest: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_noc_ingest(${j}::jsonb) AS j`,
      om_ops_oncall_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_oncall_save(${j}::jsonb) AS j`,
      om_ops_oncall_ack: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_oncall_ack(${j}::jsonb) AS j`,
      om_ops_runbook_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_runbook_save(${j}::jsonb) AS j`,
      om_ops_skill_save: () => this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_skill_save(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om_ops door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** GET /om/operations/board: tickets, PM dues, NOC events and on-call inside the caller's custody scope. */
  async board(auth: AuthContext) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const s = await this.settings();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT om_ops_board() AS j`;
    return { enabled: s.enabled, can_execute: OM_AI_CAN_EXECUTE, settings: s, ...(r[0]?.j ?? {}) };
  }

  /** POST /om/operations/faults: fault/CM/EM -> work order record + ticket envelope with the SLA clock started. */
  async createFault(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const b = parse(omFaultSchema, raw);
    const rec = await this.registers.create(auth, "corrective_work_orders", {
      ...(b.site_id ? { site_id: b.site_id } : {}),
      data: {
        wo_no: b.source_ref, title: b.title, description: b.description ?? "",
        work_type: OM_WORK_TYPE_WO[b.work_type], source: b.alarm_code ? "Alarm" : "Breakdown",
        priority: OM_PRIORITY_WO[b.priority], status: "Reported",
        reported_date: new Date().toISOString().slice(0, 10),
      },
    });
    return this.door("om_ops_ticket_create", { ...b, work_order_record_id: String(rec.id) });
  }

  /** POST /om/operations/tickets/:id/transition: respond/dispatch/pause/resume/resolve/close/cancel/reopen. */
  async transition(auth: AuthContext, id: string, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const b = parse(omTransitionSchema, raw);
    return this.door("om_ops_ticket_transition", { ticket_id: id, ...b });
  }

  /** POST /om/operations/sla/sweep: stamp BREACHED once and emit through the one Outbox. */
  async slaSweep(auth: AuthContext) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT om_ops_sla_sweep() AS j`;
    return r[0]?.j;
  }

  /** POST /om/operations/pm-plans: a PM plan / job template with its first due. */
  async savePmPlan(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    return this.door("om_ops_pm_plan_save", parse(omPmPlanSchema, raw));
  }

  /**
   * POST /om/operations/pm-plans/:id/generate: the first (or next) due becomes
   * a Preventive work order + PM ticket; the cadence advances from that due.
   */
  async generatePm(auth: AuthContext, id: string) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const plan = (await this.door("om_ops_pm_plan_due", { plan_id: id })) as {
      code: string; job_title: string; priority: keyof typeof OM_PRIORITY_WO;
      site_id: string | null; due_at: string; region_id: number;
      project_id: string | null; required_skills: string[]; safety_checks: string[];
      runbook_ref: string | null;
    } | null;
    if (!plan) throw problems.notFound();
    const rec = await this.registers.create(auth, "corrective_work_orders", {
      ...(plan.site_id ? { site_id: plan.site_id } : {}),
      data: {
        wo_no: `${plan.code}-${plan.due_at.slice(0, 10)}`, title: plan.job_title,
        work_type: "Preventive", source: "Planned", priority: OM_PRIORITY_WO[plan.priority],
        status: "Reported", reported_date: new Date().toISOString().slice(0, 10),
      },
    });
    return this.door("om_ops_pm_generate", { plan_id: id, work_order_record_id: String(rec.id) });
  }

  /** POST /om/operations/noc-events: NOC/alarm evidence ingest (idempotent by source_ref). */
  async ingestNoc(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    return this.door("om_ops_noc_ingest", parse(omNocEventSchema, raw));
  }

  /** POST /om/operations/oncall-shifts and .../:id/ack: on-call roster + acknowledgement evidence. */
  async saveOncall(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    return this.door("om_ops_oncall_save", parse(omOncallSchema, raw));
  }

  async ackOncall(auth: AuthContext, id: string) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    return this.door("om_ops_oncall_ack", { shift_id: id });
  }

  /** POST /om/operations/runbooks and /skills: runbook versions and technician skill/safety evidence. */
  async saveRunbook(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    return this.door("om_ops_runbook_save", parse(omRunbookSchema, raw));
  }

  async saveSkill(auth: AuthContext, raw: unknown) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    return this.door("om_ops_skill_save", parse(omSkillSchema, raw));
  }
}
