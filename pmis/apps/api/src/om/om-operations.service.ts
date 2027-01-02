import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { ProblemException, problems } from "../common/problem";
import { parse } from "../common/zod";
import { DbDoorService } from "../platform/db-door";
import { RegistersService } from "../registers/registers.service";
import {
  OM_AI_CAN_EXECUTE, OM_PRIORITY_SEVERITY, OM_PRIORITY_WO, OM_WORK_TYPE_WO,
  dispatchErrors, nextPmDue, omOperationsSettings, pauseErrors,
  pmDueGeneratable, slaVerdict, type OmPause, type OmPriority,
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
    private readonly dbDoor: DbDoorService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
  ) {}

  private async settings() {
    const r = await this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_settings() AS j`;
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
      om_ops_ticket_create: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_ticket_create(${j}::jsonb) AS j`,
      om_ops_ticket_transition: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_ticket_transition(${j}::jsonb) AS j`,
      om_ops_pm_plan_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_pm_plan_save(${j}::jsonb) AS j`,
      om_ops_pm_plan_due: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_pm_plan_due(${j}::jsonb) AS j`,
      om_ops_pm_generate: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_pm_generate(${j}::jsonb) AS j`,
      om_ops_noc_ingest: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_noc_ingest(${j}::jsonb) AS j`,
      om_ops_oncall_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_oncall_save(${j}::jsonb) AS j`,
      om_ops_oncall_ack: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_oncall_ack(${j}::jsonb) AS j`,
      om_ops_runbook_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_runbook_save(${j}::jsonb) AS j`,
      om_ops_skill_save: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_skill_save(${j}::jsonb) AS j`,
      om_ops_dispatch_context: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_dispatch_context(${j}::jsonb) AS j`,
      om_ops_delete: () => this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_delete(${j}::jsonb) AS j`,
    }[fn];
    if (!q) throw new Error(`unknown om_ops door ${fn}`);
    const r = await q();
    return r[0]?.j;
  }

  /** GET /om/operations/board: tickets, PM dues, NOC events and on-call inside the caller's custody scope. */
  /** GET /om/operations/assets?site_id= (REL-10, 12937): fault asset picker. */
  async assetsForSite(siteId: string) {
    const r = await this.dbDoor.queryRows<{ j: unknown }[]>`
      SELECT om_assets_for_site_json(${siteId}::uuid) AS j`.catch(() => [{ j: { items: [] } }]);
    return r[0]?.j ?? { items: [] };
  }

  async board(auth: AuthContext) {
    await this.access.requireModuleView(auth, "corrective_work_orders");
    const s = await this.settings();
    const r = await this.dbDoor.queryRows<{ j: Record<string, unknown> }[]>`SELECT om_ops_board() AS j`;
    const board = (r[0]?.j ?? {}) as Record<string, unknown>;
    // The TS SLA rule is the display verdict (same formulas the SQL door
    // enforces): paused time is rebuilt from the ticket's closed total plus
    // its open pause, severity from the priority mapping.
    const now = new Date().toISOString();
    const tickets = (Array.isArray(board.tickets) ? board.tickets : []).map((raw) => {
      const t = raw as Record<string, unknown>;
      const opened = String(t.opened_at ?? now);
      const closedSec = Number(t.paused_total_seconds ?? 0);
      const pauses: OmPause[] = [];
      if (closedSec > 0) {
        pauses.push({
          paused_at: opened,
          resumed_at: new Date(Date.parse(opened) + closedSec * 1000).toISOString(),
          reason_code: "documented", note: "closed documented pauses",
        });
      }
      if (typeof t.paused_at === "string" && t.paused_at) {
        pauses.push({ paused_at: t.paused_at, resumed_at: null, reason_code: "documented", note: "open documented pause" });
      }
      const priority = (["P1", "P2", "P3", "P4"].includes(String(t.priority)) ? t.priority : "P3") as OmPriority;
      return {
        ...t,
        severity: OM_PRIORITY_SEVERITY[priority],
        sla: slaVerdict(s, {
          priority, opened_at: opened,
          first_response_at: typeof t.first_response_at === "string" ? t.first_response_at : null,
          resolved_at: typeof t.resolved_at === "string" ? t.resolved_at : null,
          pauses, now,
        }),
      };
    });
    const pmPlans = (Array.isArray(board.pm_plans) ? board.pm_plans : []).map((raw) => {
      const plan = raw as Record<string, unknown>;
      const dueAt = String(plan.next_due_at ?? plan.first_due_at ?? "");
      return {
        ...plan,
        generatable: dueAt ? pmDueGeneratable(s, dueAt, now) : false,
        following_due_at: dueAt ? nextPmDue(dueAt, Number(plan.interval_days ?? 0)) : null,
      };
    });
    return { enabled: s.enabled, can_execute: OM_AI_CAN_EXECUTE, settings: s, ...board, tickets, pm_plans: pmPlans };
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
    const s = await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const b = parse(omTransitionSchema, raw);
    if (b.action === "pause") {
      const errors = pauseErrors(s, b.pause_reason ?? "", b.note ?? "");
      if (errors.length) {
        throw problems.validation(errors.map((code) => ({ path: "/pause_reason", code, message: code })));
      }
    }
    if (b.action === "dispatch") {
      if (!b.assignee_user_id) {
        throw problems.validation([{ path: "/assignee_user_id", code: "required", message: "dispatch needs an assignee" }]);
      }
      const ctx = (await this.door("om_ops_dispatch_context", {
        ticket_id: id, assignee_user_id: b.assignee_user_id,
      })) as {
        required_skills?: string[]; safety_checks?: string[]; runbook_ref?: string | null;
        credentials?: { code: string; kind: "skill" | "safety"; expires_at: string | null }[];
      };
      const errors = dispatchErrors(s, {
        required_skills: ctx.required_skills ?? [],
        safety_checks: ctx.safety_checks ?? [],
        runbook_ref: ctx.runbook_ref ?? null,
        runbook_acknowledged: b.runbook_acknowledged,
        credentials: ctx.credentials ?? [],
        now: new Date().toISOString(),
      });
      if (errors.length) {
        throw problems.validation(errors.map((code) => ({ path: "/assignee_user_id", code, message: code })));
      }
    }
    const ticket = (await this.door("om_ops_ticket_transition", { ticket_id: id, ...b })) as {
      work_order_record_id?: string | null; status?: string;
    };
    // REL-13: corrective_work_orders is the record of truth. The ticket
    // envelope transition writes the register through its own update
    // path (rights, audit and gates apply; same transaction), and the
    // om_wo_register_sync trigger covers the opposite direction.
    const woStatus: Record<string, string> = {
      dispatch: "Assigned", respond: "In Progress", pause: "Waiting Parts",
      resume: "In Progress", resolve: "Resolved", close: "Closed",
      cancel: "Cancelled", reopen: "Reported",
    };
    if (ticket.work_order_record_id && woStatus[b.action]) {
      const cur = await this.registers.get(auth, "corrective_work_orders", ticket.work_order_record_id);
      const patch: Record<string, unknown> = { status: woStatus[b.action] };
      if (b.action === "dispatch") patch.dispatched_at = new Date().toISOString();
      if (b.action === "respond") patch.responded_at = new Date().toISOString();
      if (b.action === "resolve" || b.action === "close") patch.restored_at = new Date().toISOString();
      await this.registers.update(auth, "corrective_work_orders", ticket.work_order_record_id,
        String(cur.version ?? ""), { data: patch });
    }
    return ticket;
  }

  /** POST /om/operations/sla/sweep: stamp BREACHED once and emit through the one Outbox. */
  async slaSweep(auth: AuthContext) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "edit"))) throw problems.forbidden();
    const r = await this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_sla_sweep() AS j`;
    return r[0]?.j;
  }

  /** POST /om/operations/pm/generate-due (AUTO-08): generate every due PM occurrence now. */
  async generatePmDue(auth: AuthContext) {
    await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const r = await this.dbDoor.queryRows<{ j: unknown }[]>`SELECT om_ops_pm_generate_due() AS j`;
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
    const s = await this.requireEnabled();
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "create"))) throw problems.forbidden();
    const plan = (await this.door("om_ops_pm_plan_due", { plan_id: id })) as {
      code: string; job_title: string; priority: keyof typeof OM_PRIORITY_WO;
      site_id: string | null; due_at: string; region_id: number;
      project_id: string | null; required_skills: string[]; safety_checks: string[];
      runbook_ref: string | null;
      interval_days?: number;
    } | null;
    if (!plan) throw problems.notFound();
    if (!pmDueGeneratable(s, plan.due_at, new Date().toISOString())) {
      throw problems.validation([{
        path: "/due_at", code: "outside_lead_window",
        message: `PM due ${plan.due_at} is outside the ${s.pm_lead_days} day lead window`,
      }]);
    }
    const rec = await this.registers.create(auth, "corrective_work_orders", {
      ...(plan.site_id ? { site_id: plan.site_id } : {}),
      data: {
        wo_no: `${plan.code}-${plan.due_at.slice(0, 10)}`, title: plan.job_title,
        work_type: "Preventive", source: "Planned", priority: OM_PRIORITY_WO[plan.priority],
        status: "Reported", reported_date: new Date().toISOString().slice(0, 10),
      },
    });
    const generated = (await this.door("om_ops_pm_generate", {
      plan_id: id, work_order_record_id: String(rec.id),
    })) as Record<string, unknown>;
    return {
      ...generated,
      following_due_at: nextPmDue(plan.due_at, Number(plan.interval_days ?? 0)),
    };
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
  /** DELETE /om/operations/{tickets|pm-plans|noc-events|oncall-shifts|runbooks|skills}/:id */
  async deleteEntity(auth: AuthContext, entity: string, id: string, reason?: string) {
    if (!(await this.access.hasGrant(auth, "corrective_work_orders", "delete"))) throw problems.forbidden();
    return this.door("om_ops_delete", { entity, id, reason: reason ?? null });
  }
}
