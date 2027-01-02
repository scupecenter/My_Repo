import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { ProblemException, problems } from "../common/problem";
import { DbDoorService } from "../platform/db-door";
import { PmoJsonDoorService } from "../platform/pmo-json-door.service";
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
  plcProjectCopyApproveSchema,
  plcProjectCopyPreviewSchema,
  plcRelationsPlanSchema,
  plcTracePlanSchema,
  siteHubAutomationPlanSchema,
  siteHubSourceEventSchema,
  plcTemplatePreviewSchema,
  pmoPathSettingsPutSchema,
  portfolioReviewDecideSchema,
  settlementSettleSchema,
  tickEnableSchema,
} from "./pmo-path.schema";
import { assertPlcDecisionAllowed, plcActivationReadiness, plcVisibleInSwitcher, validatePlcAssignment } from "./plc-core";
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
import { steeringDecision } from "./plc-creation22/initiation";
import {
  activatePlcAlternate, assertPlcCreationSteps, assertPlcDelegation, assertPlcFieldDefinition,
  assertPlcManualCreation, assertPlcProjectHoldCancel, assertPlcProjectTransition,
  assertPlcResponsibilityMatrix, assertPlcSettingDefinition, assertPlcStagedFields, assessPlcDecision,
  nextPlcEscalation, openOrResumePlcProjectDraft, planPlcMaterialSettingChange,
} from "./plc-foundation-rules";
import {
  buildSiteHubSourceEvent,
  siteHubActionEmitsEvent,
  siteHubEmitFailureDecision, siteHubGenerationDecision, siteHubLineGuardDecision,
  siteHubPlanGuardDecision, siteHubRetryDecision, siteHubSourceIdentityDecision,
} from "./site-hub-automation.rules";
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

const mirrorOk = (v: unknown): unknown => (v === undefined ? true : v);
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
export class PmoPathService extends PmoJsonDoorService {
  constructor(door: DbDoorService, access: AccessService) {
    super(door, access);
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
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_accept(${parse(uuidSchema, id)}::uuid, ${b.funding_amount}::numeric, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/demands/project-drain */
  async drainProjects(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_project_drain() AS j`,
    );
  }

  /** GET /pmo/demands/:id/project */
  async demandProject(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_projects_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/intake-capacity?site_id=&amount= */
  async intakeCapacity(auth: AuthContext, siteId: unknown, amount: unknown) {
    await this.read(auth);
    const n = amount === undefined || amount === null || amount === "" ? null : Number(amount);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_intake_capacity(${parse(uuidSchema, siteId)}::uuid, ${Number.isFinite(n) ? n : null}::numeric) AS j`,
    );
  }

  /** GET /pmo/demands/dedupe-check?site_id=&title=&requested_by= */
  async dedupeCheck(auth: AuthContext, siteId: unknown, title: unknown, requestedBy: unknown) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_demand_dedupe_check(${parse(uuidSchema, siteId)}::uuid, ${parse(z.string().trim().min(1).max(200), title)}::text, ${parse(uuidSchema, requestedBy)}::uuid) AS j`,
    );
  }

  /** GET /pmo/demands/:id/funding-quorum */
  async fundingQuorum(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_funding_quorum_check(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/demands/:id/funding-deciders */
  async fundingDeciders(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_funding_deciders(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/gate-decisions/:id */
  async gateDecision(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/gate-decisions/:id/notify */
  async notifyGateDecision(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_notify(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/gate-decisions/:id/deliveries */
  async gateDeliveries(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_decision_deliveries_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/gate-decisions/:id/execution-complete */
  async completeGateExecution(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(executionCompleteSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_execution_complete(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/gate-executions?state= (PMO-03, migration 202612310605). */
  async gateExecutions(auth: AuthContext, state?: string) {
    await this.read(auth);
    const st = state && ["pending_manual", "completed", "cancelled"].includes(state) ? state : null;
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_executions_json(${st}::text) AS j`,
    );
  }

  /** GET /pmo/gate-due */
  async gateDue(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_due_status() AS j`,
    );
  }

  /** POST /pmo/gate-due */
  async saveGateDue(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(gateDueSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_due_save(${b.gate_key}::text, ${b.subject_kind}::text, ${b.subject_id}::uuid, ${b.due_date}::date, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/automation/kinds */
  async automationKinds(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_kinds() AS j`,
    );
  }

  /** GET /pmo/automation/flows */
  async automationFlows(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_flows_json() AS j`,
    );
  }

  /** POST /pmo/automation/flows */
  async registerAutomationFlow(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationRegisterSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_register(${b.kind}::text, ${b.code}::text, ${b.name_en}::text, ${b.name_ar}::text, ${JSON.stringify(b.actions)}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/automation/flows/:id/enable */
  async setAutomationFlowEnabled(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationEnableSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_flow_set_enabled(${parse(uuidSchema, id)}::uuid, ${b.enabled}::boolean, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/automation/emit */
  async emitAutomation(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(automationEmitSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_automation_emit(${b.kind}::text, ${JSON.stringify(b.subject)}::jsonb) AS j`,
    );
  }

  /** GET /pmo/ticks */
  async ticks(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ticks_json() AS j`,
    );
  }

  /** POST /pmo/ticks/run-all */
  async runAllTicks(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_run_all() AS j`,
    );
  }

  /** POST /pmo/ticks/:code/run */
  async runTick(_auth: AuthContext, code: string) {
    await this.access.requireAdmin("admin.settings", "edit");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_run(${parse(tickCodeSchema, code)}::text) AS j`,
    );
  }

  /** POST /pmo/ticks/:code/enable */
  async setTickEnabled(_auth: AuthContext, code: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(tickEnableSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tick_set_enabled(${parse(tickCodeSchema, code)}::text, ${b.enabled}::boolean, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/portfolio-reviews */
  async portfolioReviews(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_reviews_json() AS j`,
    );
  }

  /** POST /pmo/portfolio-reviews/:id/decide */
  async decidePortfolioReview(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(portfolioReviewDecideSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_review_decide(${parse(uuidSchema, id)}::uuid, ${b.outcome}::text,
          ${b.rationale}::text, ${b.conditions ?? null}::text) AS j`,
    );
  }

  /** GET /pmo/governance/types */
  async governanceTypes(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_governance_types_json() AS j`,
    );
  }

  /** GET /pmo/governance/route?subject_kind=&subject_id=&area= */
  async governanceRoute(auth: AuthContext, subjectKind: unknown, subjectId: unknown, area: unknown) {
    await this.read(auth);
    const kind = parse(subjectKindSchema, subjectKind);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_governance_route(${kind}::text, ${parse(uuidSchema, subjectId)}::uuid, ${area === undefined || area === null || area === "" ? null : String(area)}::text) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/board */
  async board(auth: AuthContext, id: string) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_json(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/board */
  async saveBoardMember(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(boardSaveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_save(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.seat}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/board/remove */
  async removeBoardMember(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(boardRemoveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_board_remove(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/maturity?scope=&site_id=&portfolio_id= */
  async maturity(auth: AuthContext, scope: unknown, siteId: unknown, portfolioId: unknown) {
    await this.read(auth);
    const s = parse(scopeSchema, scope);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_maturity_measure(${s}::text, ${siteId === undefined || siteId === null || siteId === "" ? null : parse(uuidSchema, siteId)}::uuid, ${portfolioId === undefined || portfolioId === null || portfolioId === "" ? null : parse(uuidSchema, portfolioId)}::uuid) AS j`,
    );
  }

  /** POST /pmo/maturity/assess */
  async assessMaturity(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(maturityAssessSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_maturity_assess(${b.subject_kind}::text, ${b.subject_id}::uuid, ${b.level}::int, ${b.note}::text, ${b.evidence ? JSON.stringify(b.evidence) : null}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/approval-areas */
  async approvalAreas(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_approval_areas_json() AS j`,
    );
  }

  /** GET /pmo/settlements */
  async settlements(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_settlements_json() AS j`,
    );
  }

  /** POST /pmo/settlements/:id/settle */
  async settleSettlement(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(settlementSettleSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_settlement_settle(${parse(uuidSchema, id)}::uuid, ${b.amount}::numeric, ${b.currency}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo/reconciliation-runs */
  async reconciliationRuns(auth: AuthContext) {
    await this.read(auth);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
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
      const mp = b.mirror_preview ?? {};
      return { ...plcTemplatePreview({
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
      }), mirror_preview: b.mirror_preview ? {
          steeringDecision: 'steeringDecision' in mp ? mirrorOk(steeringDecision(...(mp.steeringDecision as Parameters<typeof steeringDecision>))) : null,
          openOrResumePlcProjectDraft: 'openOrResumePlcProjectDraft' in mp ? mirrorOk(openOrResumePlcProjectDraft(...(mp.openOrResumePlcProjectDraft as Parameters<typeof openOrResumePlcProjectDraft>))) : null,
          assertPlcCreationSteps: 'assertPlcCreationSteps' in mp ? mirrorOk(assertPlcCreationSteps(...(mp.assertPlcCreationSteps as Parameters<typeof assertPlcCreationSteps>))) : null,
          assertPlcStagedFields: 'assertPlcStagedFields' in mp ? mirrorOk(assertPlcStagedFields(...(mp.assertPlcStagedFields as Parameters<typeof assertPlcStagedFields>))) : null,
          assertPlcManualCreation: 'assertPlcManualCreation' in mp ? mirrorOk(assertPlcManualCreation(...(mp.assertPlcManualCreation as Parameters<typeof assertPlcManualCreation>))) : null,
          assertPlcProjectTransition: 'assertPlcProjectTransition' in mp ? mirrorOk(assertPlcProjectTransition(...(mp.assertPlcProjectTransition as Parameters<typeof assertPlcProjectTransition>))) : null,
          assertPlcProjectHoldCancel: 'assertPlcProjectHoldCancel' in mp ? mirrorOk(assertPlcProjectHoldCancel(...(mp.assertPlcProjectHoldCancel as Parameters<typeof assertPlcProjectHoldCancel>))) : null,
          assertPlcSettingDefinition: 'assertPlcSettingDefinition' in mp ? mirrorOk(assertPlcSettingDefinition(...(mp.assertPlcSettingDefinition as Parameters<typeof assertPlcSettingDefinition>))) : null,
          planPlcMaterialSettingChange: 'planPlcMaterialSettingChange' in mp ? mirrorOk(planPlcMaterialSettingChange(...(mp.planPlcMaterialSettingChange as Parameters<typeof planPlcMaterialSettingChange>))) : null,
          assertPlcFieldDefinition: 'assertPlcFieldDefinition' in mp ? mirrorOk(assertPlcFieldDefinition(...(mp.assertPlcFieldDefinition as Parameters<typeof assertPlcFieldDefinition>))) : null,
          assertPlcResponsibilityMatrix: 'assertPlcResponsibilityMatrix' in mp ? mirrorOk(assertPlcResponsibilityMatrix(...(mp.assertPlcResponsibilityMatrix as Parameters<typeof assertPlcResponsibilityMatrix>))) : null,
          assessPlcDecision: 'assessPlcDecision' in mp ? mirrorOk(assessPlcDecision(...(mp.assessPlcDecision as Parameters<typeof assessPlcDecision>))) : null,
          assertPlcDelegation: 'assertPlcDelegation' in mp ? mirrorOk(assertPlcDelegation(...(mp.assertPlcDelegation as Parameters<typeof assertPlcDelegation>))) : null,
          activatePlcAlternate: 'activatePlcAlternate' in mp ? mirrorOk(activatePlcAlternate(...(mp.activatePlcAlternate as Parameters<typeof activatePlcAlternate>))) : null,
          nextPlcEscalation: 'nextPlcEscalation' in mp ? mirrorOk(nextPlcEscalation(...(mp.nextPlcEscalation as Parameters<typeof nextPlcEscalation>))) : null,
          siteHubRetryDecision: 'siteHubRetryDecision' in mp ? mirrorOk(siteHubRetryDecision(...(mp.siteHubRetryDecision as Parameters<typeof siteHubRetryDecision>))) : null,
          siteHubPlanGuardDecision: 'siteHubPlanGuardDecision' in mp ? mirrorOk(siteHubPlanGuardDecision(...(mp.siteHubPlanGuardDecision as Parameters<typeof siteHubPlanGuardDecision>))) : null,
          siteHubLineGuardDecision: 'siteHubLineGuardDecision' in mp ? mirrorOk(siteHubLineGuardDecision(...(mp.siteHubLineGuardDecision as Parameters<typeof siteHubLineGuardDecision>))) : null,
          siteHubSourceIdentityDecision: 'siteHubSourceIdentityDecision' in mp ? mirrorOk(siteHubSourceIdentityDecision(...(mp.siteHubSourceIdentityDecision as Parameters<typeof siteHubSourceIdentityDecision>))) : null,
          siteHubEmitFailureDecision: 'siteHubEmitFailureDecision' in mp ? mirrorOk(siteHubEmitFailureDecision(...(mp.siteHubEmitFailureDecision as Parameters<typeof siteHubEmitFailureDecision>))) : null,
        } : null };
    } catch (e) {
      throw problems.validation([
        { path: "/operation", code: "plc_template_preview", message: (e as Error).message },
      ]);
    }
  }

  /**
   * The preview/approval input of one project copy. Site Hub slice 1: the list definition
   * pinned at submit/approval is the live one read here on the server (Settings > Registers
   * alone, ui.features site_hub names) with its ui.features version (0 is the seeded
   * definition); the caller never supplies the lists, so a forged definition cannot enter
   * the frozen copy. Approval additionally stores the pin (migration 12416), and the storage
   * door reads the same definition again and refuses a stale pin.
   */
  private async plcProjectCopyInput(b: z.infer<typeof plcProjectCopyPreviewSchema>) {
    const hubRows = await this.door.queryRows<{ j: { version?: number; sections?: { site_hub?: { names?: unknown } } } }[]>`
      SELECT ui_features_json() AS j`;
    const hub = hubRows[0]?.j;
    const hubNames = Array.isArray(hub?.sections?.site_hub?.names) ? hub.sections.site_hub.names : undefined;
    return {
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
      siteHub: hubNames ? { lists: hubNames as never, definitionVersion: hub?.version ?? 0 } : undefined,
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
    };
  }

  /** POST /pmo/plc/project-copy/preview — PLC-010..PLC-016, no write. */
  async plcProjectCopyPreview(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(plcProjectCopyPreviewSchema, raw ?? {});
    try {
      const preview = plcProjectCopyPreview(await this.plcProjectCopyInput(b));
      const assignment = b.assignment
        ? validatePlcAssignment({
            copy: preview.copy as never,
            assignment: {
              projectId: b.project_id, stageCode: b.assignment.stage_code,
              wbsPackageId: b.assignment.wbs_package_id, kind: b.assignment.kind,
              milestoneKind: b.assignment.milestone_kind },
            wbsPackageProjectId: b.assignment.wbs_package_project_id })
        : null;
      return { ...preview, assignment,
        activation_readiness: plcActivationReadiness({
          copy: preview.copy as never,
          ownerAssigned: b.activation?.owner_assigned ?? false,
          wbsLinked: b.activation?.wbs_linked ?? !!assignment,
          gateDecisionRecorded: b.activation?.gate_decision_recorded ?? false }),
        visible_in_switcher: plcVisibleInSwitcher(preview.copy.state) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw problems.validation([
        { path: "/template", code: "plc_project_copy_preview", message: (e as Error).message },
      ]);
    }
  }

  /**
   * POST /pmo/plc/project-copy/approve — approval of the PLC project copy (migration 12416).
   * The same frozen copy the preview builds (customisation floors, material reasons, submit
   * freeze, Site Hub definition pinned from the live server reading) is approved by the
   * signed-in actor: admin.settings edit, never the creator/submitter, right checked current.
   * The storage door stores the pin (definition, version, fingerprint) and checks the
   * definition again server-side, so publishing a newer definition afterwards changes the
   * live lists only and never this project. Approval is not activation.
   */
  async plcProjectCopyApprove(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcProjectCopyApproveSchema, raw ?? {});
    let preview;
    try {
      preview = plcProjectCopyPreview(await this.plcProjectCopyInput(b));
      assertPlcDecisionAllowed({
        snapshot: {
          projectId: preview.copy.projectId,
          lifecycleVersion: preview.frozenAtSubmit.lifecycleVersion,
          fingerprint: preview.frozenAtSubmit.fingerprint,
          policy: preview.frozenAtSubmit.policy,
          submittedBy: preview.frozenAtSubmit.submittedBy,
          submittedAt: preview.frozenAtSubmit.submittedAt,
        },
        copy: {
          projectId: preview.copy.projectId,
          templateCode: preview.copy.templateCode,
          lifecycleVersion: preview.copy.lifecycleVersion,
          stages: preview.copy.stages,
          currentStage: preview.copy.currentStage,
          state: "submitted",
          createdBy: b.created_by,
          fingerprint: preview.copy.fingerprint,
        },
        deciderId: auth.user.id,
        deciderCurrentlyAuthorised: true,
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw problems.validation([
        { path: "/template", code: "plc_project_copy_approve", message: (e as Error).message },
      ]);
    }
    const pin = preview.frozenAtSubmit.siteHub;
    if (!pin) {
      throw problems.validation([
        { path: "/sections/site_hub/names", code: "invalid", message: "The Site Hub definition is defined." },
      ]);
    }
    const stored = await this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT plc_site_hub_pin_approve(
          ${b.project_id}::uuid, ${preview.copy.templateCode}::text,
          ${preview.copy.lifecycleVersion}::int, ${preview.copy.fingerprint}::text,
          ${preview.copy.stages.map((s) => s.code)}::text[],
          ${pin.definition_version}::int, ${JSON.stringify(pin.lists)}::jsonb,
          ${pin.fingerprint}::text, ${b.reason}::text) AS j`,
    );
    return { ...preview, writes: true, approved: true, activated: false, stored_pin: stored, site_hub_pin: pin };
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

  /**
   * POST /pmo/plc/site-hub/automation/plan — Site Hub generation guard
   * (decision 450, item 9662, slice 3), compute-only. With plan_id the
   * blockers are read live from the database guard
   * (site_hub_generation_blockers, migration 12415), which includes
   * automation_disabled / flow_disabled, so this door can never say
   * allowed while the automation or its flow is disabled; an explicit
   * automationEnabled/flowEnabled false from the caller is honoured
   * on top of the database list, never overridden by it. Without
   * plan_id the
   * supplied facts are decided by the same pure rules. Opening,
   * renaming or reordering the sub-menu list emits no event.
   */
  async siteHubAutomationPlan(auth: AuthContext, raw: unknown) {
    await this.read(auth);
    const b = parse(siteHubAutomationPlanSchema, raw ?? {});
    const action = b.action ?? "generation";
    if (b.plan_id) {
      const row = await this.one<{ blockers: string[] }>(
        this.door.queryRows<{ j: { blockers: string[] } }[]>`
          SELECT site_hub_generation_blockers(${b.plan_id}::uuid) AS j`,
      );
      const blockers = [...row.blockers];
      if (b.automationEnabled === false && !blockers.includes("automation_disabled")) {
        blockers.unshift("automation_disabled");
      }
      if (b.flowEnabled === false && !blockers.includes("flow_disabled")) {
        blockers.splice(blockers.includes("automation_disabled") ? 1 : 0, 0, "flow_disabled");
      }
      return {
        plan_id: b.plan_id,
        action,
        emits_event: siteHubActionEmitsEvent(action),
        allowed: blockers.length === 0,
        blockers,
        writes: false,
      };
    }
    const decision = siteHubGenerationDecision({
      automationEnabled: b.automationEnabled ?? false,
      flowEnabled: b.flowEnabled ?? false,
      projectActivated: b.projectActivated ?? false,
      siteOrWaveJoinedToPlan: b.siteOrWaveJoinedToPlan ?? false,
      gatePassed: b.gatePassed ?? false,
      packageClosedOrCancelled: b.packageClosedOrCancelled ?? false,
      siteMoved: b.siteMoved ?? false,
      siteMoveApproved: b.siteMoveApproved ?? false,
    });
    return { action, emits_event: siteHubActionEmitsEvent(action), ...decision };
  }

  /**
   * POST /pmo/plc/site-hub/automation/source-event — the explicit
   * emit/retry door for one saved Site Hub source write. List actions
   * (open/rename/reorder) emit nothing. A source write is read back from
   * register_records (never trusted from the caller; no event type is
   * accepted from the caller either) and emitted once
   * through the existing automation_emit_event intake with its
   * deterministic, event-type-free dedupe key: a repeat is a duplicate, a disabled
   * automation/flow prevents firing, and a consumer failure stays in
   * the existing fire log/outbox for a retry that delivers once.
   * Admin only, like the other automation emit door.
   */
  async siteHubSourceEvent(auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(siteHubSourceEventSchema, raw ?? {});
    if (!siteHubActionEmitsEvent(b.action)) {
      return { action: b.action, emitted: false, reason: "list_presentation_only" };
    }
    if (!b.record_id) {
      throw problems.validation([
        { path: "/record_id", code: "required", message: "record_id names the saved source record." },
      ]);
    }
    const rows = await this.door.queryRows<{
      id: string; entity_id: string; register_key: string;
      version_no: number; version: number; site_id: string | null;
      region_id: number | null; project_id: string | null;
    }[]>`
      SELECT r.id::text AS id, r.entity_id::text AS entity_id, r.register_key,
             r.version_no, r.version, r.site_id::text AS site_id, r.region_id,
             s.project_id::text AS project_id
        FROM register_records r LEFT JOIN sites s ON s.id = r.site_id
       WHERE r.id = ${b.record_id}::uuid`;
    const rec = rows[0];
    if (!rec) throw problems.notFound();
    let event;
    try {
      event = buildSiteHubSourceEvent({
        action: "source_write",
        recordId: rec.id,
        entityId: rec.entity_id,
        registerKey: rec.register_key,
        versionNo: rec.version_no,
        version: rec.version,
        siteId: rec.site_id,
        projectId: rec.project_id,
        regionId: rec.region_id,
        actorId: auth.user.id,
      });
    } catch (e) {
      throw problems.validation([
        { path: "/record_id", code: "site_hub_source_event", message: (e as Error).message },
      ]);
    }
    const emit = await this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT automation_emit_event(${event.source}::text, ${event.event}::text,
          ${JSON.stringify(event.subject)}::jsonb, ${event.occurrenceKey}::text) AS j`,
    );
    return {
      action: b.action,
      emitted: emit.status !== "off",
      event: event.event,
      occurrence_key: event.occurrenceKey,
      emit,
    };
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
    const store = new Plc28Store(this.door.underlyingDb(), this.access);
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
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_path_metrics() AS j`,
    );
  }

  /** GET /settings/pmo-path */
  async pathSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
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
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT admin_save_pmo_path_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
  }
}
