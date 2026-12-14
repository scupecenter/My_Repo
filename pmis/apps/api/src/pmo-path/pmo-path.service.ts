import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import {
  automationEmitSchema,
  automationEnableSchema,
  automationRegisterSchema,
  boardRemoveSchema,
  boardSaveSchema,
  demandAcceptSchema,
  executionCompleteSchema,
  gateDueSchema,
  maturityAssessSchema,
  plcAutomationEventPreviewSchema,
  plcAutomationPlanSchema,
  plcAutomationTriggerPlanSchema,
  plcProjectCopyPreviewSchema,
  plcRelationsPlanSchema,
  plcTracePlanSchema,
  plcTemplatePreviewSchema,
  pmoPathSettingsPutSchema,
  portfolioReviewDecideSchema,
  settlementSettleSchema,
  tickEnableSchema,
} from "./pmo-path.schema";
import {
  plcProjectCopyPreview,
  plcTemplateCatalogue,
  plcTemplatePreview,
} from "./plc-template-wiring";
import {
  plcAutomationCatalogue,
  plcAutomationEventPreview,
  plcAutomationPlan,
  plcAutomationTriggerPlan,
} from "./plc-automation-wiring";
import {
  plcRelationsCatalogue,
  plcRelationsPlan,
} from "./plc-relations-wiring";
import {
  assessPlcHandoverClosure,
  assessPlcRequirementTrace,
  buildPlcGeneratedCharter,
  planPlcRequirementVersionChange,
  plcTraceCatalogue,
  plcTraceSettingsFromStored,
} from "./plc-requirement-trace";
import { Plc28Store } from "./plc-foundation28/persisted";
import { PLC28_DEFAULTS, PLC28_SETTINGS_KEY } from "./plc-foundation28/foundation28.service";

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const subjectKindSchema = z.enum(["project", "site", "demand", "gate_decision", "allocation", "contract"]);
const scopeSchema = z.enum(["site", "portfolio"]);
const tickCodeSchema = z.enum([
  "risk_snapshot",
  "contract_expiry",
  "allocation_expiry",
  "finance_overrun",
  "benefit_review_due",
  "gate_due",
  "portfolio_review",
]);

/**
 * PMO path and automation (contract 0.15.9670, migrations 9670-9677): the demand path that creates
 * exactly one project, gate decisions delivered through notify_emit, the unified automation registry,
 * the scheduled ticks (including the whole-portfolio review cycle) with the allocation-to-settlement link, governance routing by PMO type with
 * the named portfolio board, maturity measurement, the minimum-score threshold and the PMO approval
 * areas with funding quorum. Writes need admin.settings edit, a reason and If-Match where the row is
 * versioned, and are audited by the definer functions. The database checks the rules again.
 */
@Injectable()
export class PmoPathService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async one<T>(sql: Promise<{ j: T }[]>): Promise<T> {
    const r = await sql;
    return r[0]!.j;
  }

  private userId(auth: AuthContext): string {
    return parse(uuidSchema, auth.user.id);
  }

  private refDate(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === "") return null;
    return parse(dateStringSchema, raw);
  }

  private async read(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
  }

  /** POST /pmo/demands/:id/accept */
  async acceptDemand(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(demandAcceptSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_accept(${parse(uuidSchema, id)}::uuid, ${b.funding_amount}::numeric, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/demands/project-drain */
  async drainProjects(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_project_drain() AS j`,
    );
  }

  /** GET /pmo/demands/:id/project */
  async demandProject(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_projects_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/intake-capacity?site_id=&amount= */
  async intakeCapacity(auth: AuthContext, siteId: unknown, amount: unknown) {
    await this.read(auth);
    const n = amount === undefined || amount === null || amount === "" ? null : Number(amount);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_intake_capacity(${parse(uuidSchema, siteId)}::uuid, ${Number.isFinite(n) ? n : null}::numeric) AS j`,
    );
  }

  /** GET /pmo/demands/dedupe-check?site_id=&title=&requested_by= */
  async dedupeCheck(auth: AuthContext, siteId: unknown, title: unknown, requestedBy: unknown) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_dedupe_check(${parse(uuidSchema, siteId)}::uuid, ${parse(z.string().trim().min(1).max(200), title)}::text, ${parse(uuidSchema, requestedBy)}::uuid) AS j`,
    );
  }

  /** GET /pmo/demands/:id/funding-quorum */
  async fundingQuorum(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_funding_quorum_check(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/demands/:id/funding-deciders */
  async fundingDeciders(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_funding_deciders(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/gate-decisions/:id */
  async gateDecision(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/gate-decisions/:id/notify */
  async notifyGateDecision(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_notify(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/gate-decisions/:id/deliveries */
  async gateDeliveries(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_deliveries_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/gate-decisions/:id/execution-complete */
  async completeGateExecution(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(executionCompleteSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_execution_complete(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/gate-due */
  async gateDue(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_due_status() AS j`,
    );
  }

  /** POST /pmo/gate-due */
  async saveGateDue(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(gateDueSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_due_save(${b.gate_key}::text, ${b.subject_kind}::text, ${b.subject_id}::uuid, ${b.due_date}::date, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/automation/kinds */
  async automationKinds(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_kinds() AS j`,
    );
  }

  /** GET /pmo/automation/flows */
  async automationFlows(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_flows_json() AS j`,
    );
  }

  /** POST /pmo/automation/flows */
  async registerAutomationFlow(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationRegisterSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_register(${b.kind}::text, ${b.code}::text, ${b.name_en}::text, ${b.name_ar}::text, ${JSON.stringify(b.actions)}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/automation/flows/:id/enable */
  async setAutomationFlowEnabled(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationEnableSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_flow_set_enabled(${parse(uuidSchema, id)}::uuid, ${b.enabled}::boolean, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/automation/emit */
  async emitAutomation(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationEmitSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_emit(${b.kind}::text, ${JSON.stringify(b.subject)}::jsonb) AS j`,
    );
  }

  /** GET /pmo/ticks */
  async ticks(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ticks_json() AS j`,
    );
  }

  /** POST /pmo/ticks/run-all */
  async runAllTicks(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_run_all() AS j`,
    );
  }

  /** POST /pmo/ticks/:code/run */
  async runTick(_auth: AuthContext, code: string) {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_run(${parse(tickCodeSchema, code)}::text) AS j`,
    );
  }

  /** POST /pmo/ticks/:code/enable */
  async setTickEnabled(_auth: AuthContext, code: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(tickEnableSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_set_enabled(${parse(tickCodeSchema, code)}::text, ${b.enabled}::boolean, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/portfolio-reviews */
  async portfolioReviews(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_reviews_json() AS j`,
    );
  }

  /** POST /pmo/portfolio-reviews/:id/decide */
  async decidePortfolioReview(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(portfolioReviewDecideSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_review_decide(${parse(uuidSchema, id)}::uuid, ${b.outcome}::text,
          ${b.rationale}::text, ${b.conditions ?? null}::text) AS j`,
    );
  }

  /** GET /pmo/governance/types */
  async governanceTypes(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_governance_types_json() AS j`,
    );
  }

  /** GET /pmo/governance/route?subject_kind=&subject_id=&area= */
  async governanceRoute(auth: AuthContext, subjectKind: unknown, subjectId: unknown, area: unknown) {
    await this.read(auth);
    const kind = parse(subjectKindSchema, subjectKind);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_governance_route(${kind}::text, ${parse(uuidSchema, subjectId)}::uuid, ${area === undefined || area === null || area === "" ? null : String(area)}::text) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/board */
  async board(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/board */
  async saveBoardMember(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(boardSaveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_save(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.seat}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/board/remove */
  async removeBoardMember(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(boardRemoveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_remove(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/maturity?scope=&site_id=&portfolio_id= */
  async maturity(auth: AuthContext, scope: unknown, siteId: unknown, portfolioId: unknown) {
    await this.read(auth);
    const s = parse(scopeSchema, scope);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_maturity_measure(${s}::text, ${siteId === undefined || siteId === null || siteId === "" ? null : parse(uuidSchema, siteId)}::uuid, ${portfolioId === undefined || portfolioId === null || portfolioId === "" ? null : parse(uuidSchema, portfolioId)}::uuid) AS j`,
    );
  }

  /** POST /pmo/maturity/assess */
  async assessMaturity(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(maturityAssessSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_maturity_assess(${b.subject_kind}::text, ${b.subject_id}::uuid, ${b.level}::int, ${b.note}::text, ${b.evidence ? JSON.stringify(b.evidence) : null}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/approval-areas */
  async approvalAreas(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_approval_areas_json() AS j`,
    );
  }

  /** GET /pmo/settlements */
  async settlements(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_settlements_json() AS j`,
    );
  }

  /** POST /pmo/settlements/:id/settle */
  async settleSettlement(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(settlementSettleSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_settlement_settle(${parse(uuidSchema, id)}::uuid, ${b.amount}::numeric, ${b.currency}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/reconciliation-runs */
  async reconciliationRuns(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_reconciliation_runs_json() AS j`,
    );
  }


  /** GET /pmo/plc/template — PLC-001..PLC-008 reference, read-only. */
  async plcTemplateCatalogue(auth: AuthContext) {
    await this.read(auth);
    return plcTemplateCatalogue();
  }

  /** POST /pmo/plc/template/preview — PLC-009 preview, writes nothing. */
  async plcTemplatePreview(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcTemplatePreviewSchema, raw ?? {});
    try {
      return plcTemplatePreview({
        operation: b.operation,
        checksumVerified: b.checksum_verified,
        autoPublish: b.auto_publish,
        autoActivate: b.auto_activate,
        sections: b.sections,
        practice: b.practice
          ? {
              source: b.practice.source,
              label: b.practice.label,
              claimsComplianceOrCertification: b.practice.claims_compliance_or_certification,
              processGroupUsedAsStage: b.practice.process_group_used_as_stage,
              telecomTemplateAttributedToSource: b.practice.telecom_template_attributed_to_source,
            }
          : undefined,
        conceptChecks: b.concept_checks?.map((c) => ({ kind: c.kind, usedAs: c.used_as })),
        versionEdit: b.version_edit
          ? {
              currentVersion: b.version_edit.current_version,
              currentState: b.version_edit.current_state,
              proposedVersion: b.version_edit.proposed_version,
              impactClass: b.version_edit.impact_class,
              changeDescription: b.version_edit.change_description,
              diffPreviewed: b.version_edit.diff_previewed,
              payload: b.version_edit.payload,
            }
          : undefined,
        transition: b.transition,
        milestoneClaim: b.milestone_claim
          ? {
              satisfiedMilestone: b.milestone_claim.satisfied_milestone,
              claimedMilestone: b.milestone_claim.claimed_milestone,
            }
          : undefined,
      });
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_template_preview", message: (e as Error).message },
      ]);
    }
  }

  /** POST /pmo/plc/project-copy/preview — PLC-010..PLC-016, no write. */
  async plcProjectCopyPreview(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcProjectCopyPreviewSchema, raw ?? {});
    try {
      return plcProjectCopyPreview({
        projectId: b.project_id,
        createdBy: b.created_by,
        template: b.template,
        copyStages: b.copy_stages,
        customisation: {
          beforeApproval: b.customisation.before_approval,
          explicitlyPermitted: b.customisation.explicitly_permitted,
          addsOptional: b.customisation.adds_optional,
          disablesOptional: b.customisation.disables_optional,
          reorders: b.customisation.reorders,
          removesMandatory: b.customisation.removes_mandatory,
          quorum: b.customisation.quorum,
          quorumFloor: b.customisation.quorum_floor,
          toleranceCap: b.customisation.tolerance_cap,
          toleranceFloor: b.customisation.tolerance_floor,
          governanceFloorBreached: b.customisation.governance_floor_breached,
        },
        materialReasons: b.material_reasons,
        settings: b.settings,
        submittedBy: b.submitted_by,
        submittedAt: b.submitted_at,
        migration: b.migration
          ? {
              previewedImpact: b.migration.previewed_impact,
              approved: b.migration.approved,
              elementMapping: b.migration.element_mapping,
              unmappedElements: b.migration.unmapped_elements,
              previousVersionRetained: b.migration.previous_version_retained,
              revalidated: b.migration.revalidated,
            }
          : undefined,
        scopeUnits: b.scope_units?.map((u) => ({
          kind: u.kind,
          projectId: u.project_id,
          planProjectId: u.plan_project_id,
          hasParallelLifecycle: u.has_parallel_lifecycle,
          progressDiffersWithinStage: u.progress_differs_within_stage,
          settingsAllowDivergentProgress: u.settings_allow_divergent_progress,
          gatesRespected: u.gates_respected,
        })),
      });
    } catch (e) {
      throw problems.validation([
        { path: "/template", code: "plc_project_copy_preview", message: (e as Error).message },
      ]);
    }
  }

  /** GET /pmo/plc/automation — PLC-079..PLC-105 reference, read-only. */
  async plcAutomationCatalogue(auth: AuthContext) {
    await this.read(auth);
    return plcAutomationCatalogue();
  }

  /** POST /pmo/plc/automation/event/preview — PLC-079/080/082/083/086/101, no write. */
  async plcAutomationEventPreview(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcAutomationEventPreviewSchema, raw ?? {});
    try {
      return plcAutomationEventPreview(b);
    } catch (e) {
      throw problems.validation([
        { path: "/transition", code: "plc_automation_event_preview", message: (e as Error).message },
      ]);
    }
  }

  /** POST /pmo/plc/automation/trigger/plan — PLC-081/084/085/087..PLC-091, no write. */
  async plcAutomationTriggerPlan(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcAutomationTriggerPlanSchema, raw ?? {});
    try {
      return plcAutomationTriggerPlan(b);
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_automation_trigger_plan", message: (e as Error).message },
      ]);
    }
  }

  /** POST /pmo/plc/automation/plan — PLC-092..PLC-100, PLC-102..PLC-105, no write. */
  async plcAutomationPlan(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcAutomationPlanSchema, raw ?? {});
    try {
      return plcAutomationPlan(b);
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_automation_plan", message: (e as Error).message },
      ]);
    }
  }

  /** GET /pmo/plc/relations — PLC-074..PLC-078 reference, read-only. */
  async plcRelationsCatalogue(auth: AuthContext) {
    await this.read(auth);
    return plcRelationsCatalogue();
  }

  /** POST /pmo/plc/relations/plan — PLC-074..PLC-078, no write. */
  async plcRelationsPlan(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcRelationsPlanSchema, raw ?? {});
    try {
      return plcRelationsPlan(b);
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_relations_plan", message: (e as Error).message },
      ]);
    }
  }

  /** GET /pmo/plc/trace — topics 1/3/4/5/6/10 reference, read-only. */
  async plcTraceCatalogue(auth: AuthContext) {
    await this.read(auth);
    return plcTraceCatalogue();
  }

  /**
   * POST /pmo/plc/trace/plan — requirement trace chain (topic 1),
   * version change preserving the prior decision, generated charter
   * (topic 4) and handover/closure readiness (topic 3). Settings come
   * from the stored plc28 hierarchy (global -> tenant -> project -> role
   * -> user); locked guards cannot be relaxed. With persist=true the run
   * is saved through the existing plc28 record doors (scoped record with
   * links/events/audit) under the real module.action grid, and an
   * optional recipient is notified through the unified centre. WBS stays
   * in #3873 and change/closure decisions stay in #3915.
   */
  async plcTracePlan(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcTracePlanSchema, raw ?? {});
    const store = new Plc28Store(this.db, this.access);
    const stored = await store.effectiveSettings(PLC28_SETTINGS_KEY, PLC28_DEFAULTS, b.project ?? null);
    const settings = plcTraceSettingsFromStored(
      (stored.trace ?? {}) as Record<string, unknown>,
    );
    let result: Record<string, unknown>;
    try {
      if (b.operation === "assess_trace") {
        if (!b.trace) throw new Error("trace is required for assess_trace");
        result = { ...assessPlcRequirementTrace(b.trace, settings) };
      } else if (b.operation === "version_change") {
        if (!b.trace || !b.newVersion || !b.changeRequestId) {
          throw new Error("trace, newVersion and changeRequestId are required for version_change");
        }
        result = { ...planPlcRequirementVersionChange({
          previous: b.trace, newVersion: b.newVersion,
          changeRequestId: b.changeRequestId, changeApproved: b.changeApproved === true, settings,
        }) };
      } else if (b.operation === "generated_charter") {
        if (!b.charter) throw new Error("charter is required for generated_charter");
        result = buildPlcGeneratedCharter(b.charter);
      } else {
        if (!b.projectId || !b.traces) throw new Error("projectId and traces are required for handover_closure");
        result = assessPlcHandoverClosure({
          projectId: b.projectId, traces: b.traces,
          operationalGoLive: b.operationalGoLive ?? null,
          technicalAcceptance: b.technicalAcceptance ?? null,
          openConditions: b.openConditions, liveExceptions: b.liveExceptions,
          benefitsFollowUp: b.benefitsFollowUp ?? null, settings,
        });
      }
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_trace_plan", message: (e as Error).message },
      ]);
    }
    if (!b.persist) return { operation: b.operation, persisted: false, result };
    const item = b.operation === "handover_closure" ? "PLC-005" : "PLC-023";
    const ctx = await store.context(auth, [item]);
    store.require(ctx, item, "edit");
    const traces = b.traces ?? (b.trace ? [b.trace] : []);
    const links = traces.flatMap((t) => [
      { type: "requirement", id: t.requirementId },
      ...(t.wbsPackageCode ? [{ type: "wbs_package", id: t.wbsPackageCode }] : []),
      ...(t.taskIds ?? []).map((id) => ({ type: "task", id })),
      ...(t.evidence ?? []).map((e) => ({ type: "evidence", id: e.id })),
      ...(t.acceptanceDecision ? [{ type: "acceptance_decision", id: t.acceptanceDecision.id }] : []),
      ...(t.changeRequestId ? [{ type: "change_request", id: t.changeRequestId }] : []),
    ]);
    const record = await store.saveRecord({
      item, kind: `plc_trace_${b.operation}`,
      title: `${item} plc trace ${b.operation}`,
      payload: { operation: b.operation, input: b, result },
      links, project: b.project ?? null, status: "done",
    });
    if (b.notifyRecipientId) {
      await store.notify(record.id, b.notifyRecipientId,
        `PLC trace ${b.operation}`, "Requirement trace assessment recorded.",
        "/pmo/plc-foundation");
    }
    return { operation: b.operation, persisted: true, recordId: record.id, item, result };
  }

  /** GET /pmo/path/metrics */
  async pathMetrics(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_path_metrics() AS j`,
    );
  }

  /** GET /settings/pmo-path */
  async pathSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_path_settings_json() AS j`,
    );
  }

  /** PUT /settings/pmo-path */
  async savePathSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(pmoPathSettingsPutSchema, raw);
    const { reason, ...config } = b;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT admin_save_pmo_path_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
  }
}
