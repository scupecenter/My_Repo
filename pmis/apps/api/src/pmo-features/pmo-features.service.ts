import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import {
  analyseDependencies,
  crossProjectImpact,
  dependencyCycle,
  type ProjectDependencyEdge,
} from "./pmo-dependency-graph";
import { DbService } from "../db/db.service";
import { withControlledDocumentRefs } from "./pmo-controlled-documents";
import {
  assessPlcChangeFeasibility,
  plcChangeSettingsFromStored,
} from "./plc-change-feasibility-rules";
import {
  assessInit07ChangeLinks,
  init07LinkSettingsFromStored,
  type Init07Role,
} from "./init07-governance-links.rules";
import {
  assessInitiationContext,
  planInitiationApply,
  CHANGE_AUTOMATION_DEFAULTS,
} from "./initiation-stakeholder-configuration-rules";
import {
  delegationDecision,
  irr,
  npv,
  paybackPeriods,
  redNarrativeErrors,
  withinTolerance,
} from "./pmo-governance.rules";
import {
  SETTINGS_DEFAULT_REVIEW,
  auditSettingsDefaults,
  settingsDefaultErrors,
} from "./settings-defaults.rules";
import {
  VALUE_CONTROL_SETTINGS,
  benefitsLeakage,
  costOfDelay,
  earlyWarning,
  healthIndex,
  infraReadinessGate,
  reprioritizationProposals,
  roiPct,
  towerExceptionState,
  towerOwnerGaps,
  valueScore,
} from "./pmo-value-control.rules";
import {
  PMO_AI_SECTOR_SETTINGS,
  budgetVariance,
  clauseContradictions,
  clauseExtractionErrors,
  compareBids,
  compareClauseVersions,
  contractorScorecard,
  criticalPathDays,
  obligationAlertsDue,
  procurementAnomalies,
  resourceConflicts,
  riskEarlyWarning,
  rootCauseHypotheses,
  scheduleConstraintBreaches,
  threeWayMatch,
  whatIfDelay,
} from "./pmo-ai-sector.rules";
import {
  AI_SCHEDULING_DEFAULTS,
  checkSchedule,
  followUpDraft,
  resourceConflicts as schedulingResourceConflicts,
  validateRiskLink,
} from "./ai-scheduling-resources.rules";
import { Ai48Store } from "../ai-design48/persisted";
import {
  aiAssistLinkSchema,
  aiAssistantSchema,
  aiForecastComputeSchema,
  aiForecastSaveSchema,
  aiNextActionCreateSchema,
  aiNextActionPutSchema,
  auditPackageBuildSchema,
  baselineRefreezeSchema,
  benefitsRollupComputeSchema,
  boardCreateSchema,
  capacityAllocationSchema,
  capacityForecastSchema,
  ccbMemberSchema,
  changeCreateSchema,
  changeDecideSchema,
  changePutSchema,
  commentLinkSchema,
  commsItemSchema,
  commsPlanCreateSchema,
  commsPlanPutSchema,
  controlledDocumentCreateSchema,
  controlledDocumentPutSchema,
  dependencyCreateSchema,
  dependencyPutSchema,
  gateEnforceSchema,
  governanceSaveSchema,
  governanceSettingsSchema,
  gateEvidenceSchema,
  lessonCreateSchema,
  lessonPutSchema,
  lessonSuggestSchema,
  lessonSuggestionStatusSchema,
  monteCarloRunSchema,
  optimizationStoreSchema,
  initiationCommunicationReleaseSchema,
  initiationContextApplySchema,
  initiationContextAssessSchema,
  initiationContextUndoSchema,
  plcChangeAssessSchema,
  pmoFeaturesSettingsPutSchema,
  portalGrantSchema,
  programmeCreateSchema,
  programmeProjectSchema,
  programmePutSchema,
  roadmapItemCreateSchema,
  roadmapItemPutSchema,
  roadmapMoveSchema,
  roadmapScenarioSchema,
  scenarioCreateSchema,
  scenarioProjectSchema,
  scenarioPutSchema,
  stakeholderCreateSchema,
  stakeholderPutSchema,
} from "./pmo-features.schema";

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A seeded generator: the same seed and inputs always store the same distribution. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The inverse CDF of a triangular distribution (min, likely, max). */
function triangular(u: number, min: number, likely: number, max: number): number {
  if (max <= min) return min;
  const c = (likely - min) / (max - min);
  if (u < c) return min + Math.sqrt(u * (max - min) * (likely - min));
  return max - Math.sqrt((1 - u) * (max - min) * (max - likely));
}

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

type MonteCarloInput = {
  project_id: string;
  optimistic_days: number;
  likely_days: number;
  pessimistic_days: number;
  cost_low: number;
  cost_likely: number;
  cost_high: number;
  correlation_group?: string;
  actuals_jsonb?: Record<string, unknown>;
  source?: string;
};

/**
 * PMO missing features (contract 0.15.9690, migrations 9690-9699, H-01..H-16): programmes, cross-project
 * dependencies, change control with Kill/Hold enforcement, portfolio Monte Carlo, portfolio optimization,
 * capacity heatmaps and forecast, AI-assisted planning, stakeholders and communications, audit packages,
 * roadmap, lessons, benefits rollup, comments on PMO records, controlled documents, executive portal.
 *
 * Reads are gated in SQL by portfolio membership (decision Q-1): a caller sees only the portfolios they
 * belong to, a System Admin sees every portfolio. Writes need admin.settings edit, a reason and If-Match
 * where the row is versioned, and are audited by the definer functions. The database checks the rules
 * again. Nothing here calls a live AI provider and nothing is activated live: JOBS/SMTP/VAPID activation
 * happens only in the isolated test environment, later.
 */
@Injectable()
export class PmoFeaturesService {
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

  private async admin(): Promise<void> {
    await this.access.requireAdmin("admin.settings", "edit");
  }

  /** GET /pmo-features/refs: the explicit dependency record (which carriers are present yet). */
  async refs(auth: AuthContext) {
    void auth;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_features_refs_json() AS j`,
    );
  }

  /** GET /settings/pmo-features */
  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_features_settings_json() AS j`,
    );
  }

  /** PUT /settings/pmo-features */
  async saveSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(pmoFeaturesSettingsPutSchema, raw);
    const { reason, ...config } = b;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT admin_save_pmo_features_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    );
  }

  /** GET /pmo-features/plc-change/settings: the stored PLC-072/073 settings (read-only). */
  async plcChangeSettings(auth: AuthContext) {
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    return { items: ["PLC-072", "PLC-073"], settings: plcChangeSettingsFromStored(stored) };
  }

  /**
   * POST /pmo-features/plc-change/assess (PLC-072/073): compute-only.
   * The stored settings alone gate it (the body cannot supply or widen
   * them); nothing is written, no baseline is created here, and a
   * disabled block or the kill switch refuses closed.
   */
  async assessPlcChange(auth: AuthContext, raw: unknown) {
    const b = parse(plcChangeAssessSchema, raw);
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    try {
      const assessed = assessPlcChangeFeasibility(plcChangeSettingsFromStored(stored), {
        change: {
          id: b.change.id, projectId: b.change.project_id, title: b.change.title,
          reason: b.change.reason, requestedBy: b.change.requested_by,
          impacts: b.change.impacts,
        },
        approved: b.approved, approverId: b.approver_id,
        currentBaselineVersion: b.current_baseline_version,
        previousBaselineRetained: b.previous_baseline_retained,
        writesOverPreviousBaseline: b.writes_over_previous_baseline,
        gateMandatory: b.gate_mandatory,
        review: b.review
          ? {
              gateKey: b.review.gate_key, gateMandatory: b.review.gate_mandatory,
              verdict: b.review.verdict, updatedRationale: b.review.updated_rationale,
              initialRationale: b.review.initial_rationale, reviewedBy: b.review.reviewed_by,
              evidenceRefs: b.review.evidence_refs,
            }
          : null,
      });
      // INIT-07: optional stakeholder/governance links for the same
      // change, gated by the same stored settings (enabled/kill
      // switch) plus stored init07 tolerances. Compute only; AI may
      // have drafted the proposal, it never decides.
      const plcSettings = plcChangeSettingsFromStored(stored);
      const init07Links = b.init07_links
        ? assessInit07ChangeLinks(
            init07LinkSettingsFromStored({
              ...stored,
              enabled: plcSettings.plc_change_enabled,
              kill_switch: plcSettings.plc_kill_switch,
            }),
            {
              projectId: b.change.project_id,
              changeRequestId: b.change.id,
              requestedBy: b.change.requested_by,
              proposedByAi: b.init07_links.proposed_by_ai,
              affected: b.init07_links.affected.map((a) => ({
                kind: a.kind, id: a.id, ownerId: a.owner_id,
              })),
              stakeholderUserIds: b.init07_links.stakeholder_user_ids,
              assignments: b.init07_links.assignments.map((a) => ({
                userId: a.user_id, role: a.role as Init07Role,
                projectId: a.project_id, stageCode: a.stage_code ?? null,
                workPackageId: a.work_package_id ?? null,
                isPrimary: a.is_primary, deputyUserId: a.deputy_user_id ?? null,
              })),
              scheduleShiftDays: b.init07_links.schedule_shift_days,
              costShiftPct: b.init07_links.cost_shift_pct,
              touchesFrozenBaseline: b.init07_links.touches_frozen_baseline,
              affectsAcceptance: b.init07_links.affects_acceptance,
              affectsQuality: b.init07_links.affects_quality,
              affectsBenefits: b.init07_links.affects_benefits,
            },
          )
        : null;
      return { ...assessed, init07_links: init07Links };
    } catch (e) {
      throw problems.validation([
        { path: "/plc-change", code: "invalid", message: e instanceof Error ? e.message : String(e) },
      ]);
    }
  }

  /**
   * POST /pmo-features/initiation/context-assess: compute-only
   * initiation stakeholder/communications + configuration/change
   * context check. The stored plc_* settings alone gate it (the body
   * cannot supply or widen them); nothing is written and nothing is
   * sent, and a disabled block or the kill switch refuses closed.
   */
  async assessInitiationContext(auth: AuthContext, raw: unknown) {
    const b = parse(initiationContextAssessSchema, raw);
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    const settings = plcChangeSettingsFromStored(stored);
    try {
      if (!settings.plc_change_enabled || settings.plc_kill_switch) {
        throw new Error("initiation context assessment is disabled in the stored settings");
      }
      const grants: string[] = [];
      for (const [module_, action] of [
        ["approvals", "approve"], ["change_control", "approve"],
        ["change_control", "view"], ["change_control", "edit"],
        ["dashboard", "view"],
      ] as const) {
        if (await this.access.hasGrant(auth, module_, action)) {
          grants.push(`${module_}.${action}`);
        }
      }
      const bool = (v: unknown, fallback: boolean) =>
        (typeof v === "boolean" ? v : fallback);
      return assessInitiationContext({
        actor: {
          userId: this.userId(auth),
          grants,
          proposedByAi: b.proposed_by_ai === true,
        },
        settings: {
          notifyStakeholdersOnDecision: bool(
            stored.notify_stakeholders_on_decision,
            CHANGE_AUTOMATION_DEFAULTS.notifyStakeholdersOnDecision),
          refreezeBaselineOnApproval: bool(
            stored.refreeze_baseline_on_approval,
            CHANGE_AUTOMATION_DEFAULTS.refreezeBaselineOnApproval),
          updateCommunicationPlanOnApproval: bool(
            stored.update_communication_plan_on_approval,
            CHANGE_AUTOMATION_DEFAULTS.updateCommunicationPlanOnApproval),
          automationNeedsApprovedChange: true,
          requesterCannotApprove: true,
        },
        decision: b.change?.decision
          ? {
              decision: b.change.decision,
              decidedBy: this.userId(auth),
              reason: b.change.decision_reason ?? "",
            }
          : null,
        stakeholders: b.stakeholders.map((x) => ({
          id: x.id, projectCode: x.project_code, phaseCode: x.phase_code,
          name: x.name, role: x.role, influence: x.influence, interest: x.interest,
          ownerId: x.owner_id, channel: x.channel, cadence: x.cadence,
          decisionRights: x.decision_rights,
        })),
        communications: b.communications.map((x) => ({
          id: x.id, projectCode: x.project_code, stakeholderIds: x.stakeholder_ids,
          subject: x.subject, channel: x.channel, state: x.state,
          releasedBy: x.released_by,
        })),
        configurationItems: b.configuration_items.map((x) => ({
          id: x.id, projectCode: x.project_code, name: x.name, kind: x.kind,
          version: x.version, state: x.state, ownerId: x.owner_id,
          baselineVersion: x.baseline_version, relations: x.relations,
          approvedBy: x.approved_by,
        })),
        change: b.change
          ? {
              id: b.change.id, projectCode: b.change.project_code, title: b.change.title,
              justification: b.change.justification, scopeIn: b.change.scope_in,
              scopeOut: b.change.scope_out, impacts: b.change.impacts,
              configurationItemIds: b.change.configuration_item_ids,
              notifyStakeholderIds: b.change.notify_stakeholder_ids,
              requestedBy: b.change.requested_by,
              currentBaselineVersion: b.change.current_baseline_version,
            }
          : null,
      });
    } catch (e) {
      throw problems.validation([
        { path: "/initiation", code: "invalid", message: e instanceof Error ? e.message : String(e) },
      ]);
    }
  }


  private initiationStore(): Ai48Store {
    return new Ai48Store(this.db, this.access);
  }

  private async initiationGrants(auth: AuthContext): Promise<string[]> {
    const grants: string[] = [];
    for (const [module_, action] of [
      ["approvals", "approve"], ["change_control", "approve"],
      ["change_control", "view"], ["change_control", "edit"],
      ["dashboard", "view"],
    ] as const) {
      if (await this.access.hasGrant(auth, module_, action)) {
        grants.push(`${module_}.${action}`);
      }
    }
    return grants;
  }

  /**
   * POST /pmo-features/initiation/context-apply: live writing of an
   * assessed initiation context through the existing doors only —
   * stakeholders and communication plans/items (9697), change
   * requests/decisions and baseline re-freeze (9692), configuration
   * items and the context receipt as ai48 records (PLC-072), notices
   * through the ai48 outbox into the unified notification centre.
   * The stored settings gate it; an AI proposal applies as drafts
   * only (no decision, no release, no notice); a decision needs a
   * real approve grant and never comes from the requester. The
   * idempotency key replays the stored receipt; a different payload
   * under the same key conflicts.
   */
  async applyInitiationContext(auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(initiationContextApplySchema, raw);
    const assessed = await this.assessInitiationContext(auth, {
      proposed_by_ai: b.proposed_by_ai,
      stakeholders: b.stakeholders,
      communications: b.communications,
      configuration_items: b.configuration_items,
      change: b.change,
    });
    const doc = await this.settings(auth);
    const stored = (doc.change_control ?? {}) as Record<string, unknown>;
    const bool = (v: unknown, fallback: boolean) =>
      (typeof v === "boolean" ? v : fallback);
    const automation = {
      notifyStakeholdersOnDecision: bool(
        stored.notify_stakeholders_on_decision,
        CHANGE_AUTOMATION_DEFAULTS.notifyStakeholdersOnDecision),
      refreezeBaselineOnApproval: bool(
        stored.refreeze_baseline_on_approval,
        CHANGE_AUTOMATION_DEFAULTS.refreezeBaselineOnApproval),
      updateCommunicationPlanOnApproval: bool(
        stored.update_communication_plan_on_approval,
        CHANGE_AUTOMATION_DEFAULTS.updateCommunicationPlanOnApproval),
      automationNeedsApprovedChange: true as const,
      requesterCannotApprove: true as const,
    };
    const grants = await this.initiationGrants(auth);
    const actor = this.userId(auth);
    let plan;
    try {
      plan = planInitiationApply({
        proposedByAi: b.proposed_by_ai === true,
        actorId: actor,
        grants,
        change: b.change ? {
          id: b.change.id, projectCode: b.change.project_code,
          title: b.change.title, justification: b.change.justification,
          scopeIn: b.change.scope_in, scopeOut: b.change.scope_out,
          impacts: b.change.impacts,
          configurationItemIds: b.change.configuration_item_ids,
          notifyStakeholderIds: b.change.notify_stakeholder_ids,
          requestedBy: b.change.requested_by,
          currentBaselineVersion: b.change.current_baseline_version,
        } : null,
        decision: b.change?.decision ?? null,
        releaseCommunicationIds: b.release_communication_ids ?? [],
        hasBaselineVersion: Boolean(b.baseline_version_id),
        settings: automation,
      });
    } catch (e) {
      throw problems.validation([
        { path: "/initiation", code: "invalid", message: e instanceof Error ? e.message : String(e) },
      ]);
    }
    const store = this.initiationStore();
    const payloadHash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
    const existing = (await store.listRecords("PLC-072", "initiation-context", null, 50))
      .find((r) => (r.payload as Record<string, unknown>).idempotency_key === b.idempotency_key);
    if (existing) {
      const payload = existing.payload as Record<string, unknown>;
      if (payload.payload_hash !== payloadHash) {
        throw problems.validation([
          { path: "/idempotency_key", code: "conflict", message: "idempotency key was already used with a different initiation payload" },
        ]);
      }
      return { ...(payload.receipt as Record<string, unknown>), replayed: true };
    }
    const projectCode = assessed.dashboard.projectCode ?? b.change?.project_code ?? "PMIS";
    const stakeholderIds: Record<string, string> = {};
    for (const s of b.stakeholders) {
      const saved = await this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_stakeholder_save(${s.existing_id ?? null}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${s.name}::text, ${s.role}::text, ${s.influence}::integer, ${s.interest}::integer, ${`initiation ${s.phase_code}; owner ${s.owner_id}; ${s.channel}/${s.cadence}; rights ${s.decision_rights.join(", ")}`}::text, ${b.reason}::text, ${s.row_version ?? null}::int) AS j`,
      );
      stakeholderIds[s.id] = String(saved.id);
    }
    const planSaved = await this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_plan_save(NULL::uuid, ${b.portfolio_id}::uuid, ${`Initiation ${projectCode}`}::text, ${null}::text, ${"draft"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
    const communicationPlanId = String(planSaved.id);
    const communicationItemIds: Record<string, string> = {};
    for (const c of b.communications) {
      const stakeholderCadence = c.stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.cadence)
        .find((x) => x && ["daily", "weekly", "monthly", "on_event"].includes(x));
      const cadence = c.cadence ?? stakeholderCadence ?? "weekly";
      const audience = c.stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.name ?? id).join(", ");
      const item = await this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_communication_item_save(${communicationPlanId}::uuid, ${audience}::text, ${c.channel === "in-app" ? "in_app" : c.channel}::text, ${cadence}::text, ${c.subject}::text, ${null}::date, ${b.reason}::text) AS j`,
      );
      communicationItemIds[c.id] = String(item.id);
    }
    const configurationRecordIds: Record<string, string> = {};
    for (const item of b.configuration_items) {
      const record = await store.saveRecord({
        item: "PLC-072", kind: "initiation-configuration-item",
        id: item.record_id ?? null,
        title: `Configuration ${item.name} v${item.version}`,
        payload: { configuration_item: item as unknown as Record<string, unknown> },
        links: [
          { type: "project", id: item.project_code },
          ...item.relations.map((r) => ({ type: "configuration_item", id: r })),
        ],
        status: item.state === "approved" ? "approved"
          : item.state === "superseded" ? "closed" : "open",
        project: item.project_code,
      });
      configurationRecordIds[item.id] = record.id;
    }
    let changeId: string | null = null;
    let decisionResult: Record<string, unknown> | null = null;
    let refreezeResult: Record<string, unknown> | null = null;
    const supersededRecordIds: string[] = [];
    if (b.change) {
      if (!b.change.existing_id && !b.board_id) {
        throw problems.validation([
          { path: "/board_id", code: "required", message: "creating an initiation change needs its change board" },
        ]);
      }
      const impact = [
        ...Object.entries(b.change.impacts).map(([dimension, text]) => ({ dimension, text })),
        {
          scope_in: b.change.scope_in, scope_out: b.change.scope_out,
          configuration_item_ids: b.change.configuration_item_ids,
          notify_stakeholder_ids: b.change.notify_stakeholder_ids,
          current_baseline_version: b.change.current_baseline_version,
        },
      ];
      const status = plan.draftOnly ? "draft" : "submitted";
      const savedChange = await this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_change_request_save(${b.change.existing_id ?? null}::uuid, ${b.board_id ?? null}::uuid, ${b.portfolio_id}::uuid, ${b.programme_id ?? null}::uuid, ${b.project_id ?? null}::uuid, ${null}::text, ${b.baseline_version_id ?? null}::uuid, ${b.change.title}::text, ${b.change_kind ?? "scope"}::text, ${b.change.justification}::text, ${JSON.stringify(impact)}::jsonb, ${status}::text, ${b.reason}::text, ${b.change.row_version ?? null}::int) AS j`,
      );
      changeId = String(savedChange.id);
      if (b.change.decision) {
        decisionResult = await this.one<Record<string, unknown>>(
          this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
            SELECT pmo_change_decide(${changeId}::uuid, ${b.change.decision === "approved" ? "approve" : "reject"}::text, ${b.change.decision_reason ?? b.reason}::text) AS j`,
        );
        if (b.change.decision === "approved") {
          for (const itemId of b.change.configuration_item_ids) {
            const item = b.configuration_items.find((x) => x.id === itemId);
            const recordId = configurationRecordIds[itemId];
            if (!item || !recordId) continue;
            await store.saveRecord({
              item: "PLC-072", kind: "initiation-configuration-item", id: recordId,
              title: `Configuration ${item.name} v${item.version}`,
              payload: { configuration_item: { ...item, state: "superseded" } as unknown as Record<string, unknown> },
              links: [{ type: "project", id: item.project_code },
                ...item.relations.map((r) => ({ type: "configuration_item", id: r }))],
              status: "closed", project: item.project_code,
            });
            const next = await store.saveRecord({
              item: "PLC-072", kind: "initiation-configuration-item",
              title: `Configuration ${item.name} v${item.version + 1}`,
              payload: {
                configuration_item: {
                  ...item, version: item.version + 1, state: "approved",
                  baseline_version: b.change.current_baseline_version + 1,
                  approved_by: actor,
                } as unknown as Record<string, unknown>,
              },
              links: [{ type: "project", id: item.project_code },
                { type: "supersedes", id: recordId },
                { type: "change", id: changeId },
                ...item.relations.map((r) => ({ type: "configuration_item", id: r }))],
              status: "approved", project: item.project_code,
            });
            supersededRecordIds.push(recordId);
            configurationRecordIds[itemId] = next.id;
          }
          if (automation.refreezeBaselineOnApproval && b.baseline_version_id) {
            refreezeResult = await this.one<Record<string, unknown>>(
              this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
                SELECT pmo_baseline_refreeze(${b.baseline_version_id}::uuid, ${changeId}::uuid, ${b.reason}::text) AS j`,
            );
          }
          if (automation.updateCommunicationPlanOnApproval) {
            await this.one<Record<string, unknown>>(
              this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
                SELECT pmo_communication_plan_save(${communicationPlanId}::uuid, ${b.portfolio_id}::uuid, ${`Initiation ${projectCode}`}::text, ${null}::text, ${"active"}::text, ${b.reason}::text, NULL::int) AS j`,
            );
          }
        }
      }
    }
    const receipt: Record<string, unknown> = {
      assessed,
      plan,
      stakeholder_ids: stakeholderIds,
      communication_plan_id: communicationPlanId,
      communication_item_ids: communicationItemIds,
      configuration_record_ids: configurationRecordIds,
      superseded_record_ids: supersededRecordIds,
      change_id: changeId,
      decision: decisionResult,
      refreeze: refreezeResult,
      released_communication_ids: [] as string[],
      undoable: plan.undoable,
      writes: true,
      sends: false,
    };
    const contextRecord = await store.saveRecord({
      item: "PLC-072", kind: "initiation-context",
      title: `Initiation context ${projectCode}`,
      payload: {
        idempotency_key: b.idempotency_key,
        payload_hash: payloadHash,
        context: {
          portfolio_id: b.portfolio_id, project_id: b.project_id ?? null,
          project_code: projectCode,
          stakeholders: b.stakeholders, communications: b.communications,
          configuration_items: b.configuration_items, change: b.change,
        } as unknown as Record<string, unknown>,
        receipt,
      },
      links: [
        { type: "portfolio", id: b.portfolio_id },
        ...(changeId ? [{ type: "change", id: changeId }] : []),
        { type: "communication_plan", id: communicationPlanId },
        ...Object.values(configurationRecordIds).map((id) => ({ type: "configuration_item", id })),
      ],
      status: b.change?.decision === "approved" ? "approved"
        : b.change?.decision === "rejected" ? "rejected" : "open",
      idempotencyKey: b.idempotency_key,
      project: projectCode,
    });
    receipt.context_record_id = contextRecord.id;
    receipt.version = contextRecord.version;
    // Release + decision notices ride the ai48 outbox (unified
    // notification centre); planning alone sent nothing.
    const releaseIds = b.release_communication_ids ?? [];
    if (releaseIds.length) {
      await this.releaseInitiationCommunications(auth, contextRecord.id, releaseIds, b.reason);
      receipt.released_communication_ids = releaseIds;
      receipt.sends = true;
    }
    if (plan.writes.includes("notify-stakeholders") && b.change?.decision) {
      const recipients = [...new Set(b.change.notify_stakeholder_ids
        .map((id) => b.stakeholders.find((s) => s.id === id)?.user_id)
        .filter((x): x is string => Boolean(x)))];
      for (const recipient of recipients) {
        await store.notify(contextRecord.id, recipient,
          `Initiation change ${b.change.decision}: ${b.change.title}`,
          b.change.decision_reason ?? b.reason, "/pmo/initiation").catch(() => undefined);
      }
      receipt.sends = recipients.length > 0;
    }
    const saved = await store.saveRecord({
      item: "PLC-072", kind: "initiation-context", id: contextRecord.id,
      title: `Initiation context ${projectCode}`,
      payload: {
        idempotency_key: b.idempotency_key, payload_hash: payloadHash,
        context: (contextRecord.payload as Record<string, unknown>).context as Record<string, unknown>,
        receipt,
      },
      links: contextRecord.links as Array<Record<string, unknown>>,
      status: contextRecord.status, project: projectCode,
    });
    receipt.version = saved.version;
    return { ...receipt, replayed: false };
  }

  /** Release planned initiation communications: approver grant only,
   * plan goes active, stakeholder users are notified through the
   * ai48 outbox. Idempotent per communication. */
  private async releaseInitiationCommunications(
    auth: AuthContext,
    contextRecordId: string,
    communicationIds: string[],
    reason: string,
  ): Promise<Record<string, unknown>> {
    const grants = await this.initiationGrants(auth);
    if (!grants.includes("approvals.approve") && !grants.includes("change_control.approve")) {
      throw problems.validation([
        { path: "/release", code: "forbidden", message: "releasing an initiation communication needs approvals.approve" },
      ]);
    }
    const store = this.initiationStore();
    const record = await store.getRecord(contextRecordId);
    if (record.kind !== "initiation-context") {
      throw problems.validation([
        { path: "/context_record_id", code: "invalid", message: "that record is not an initiation context" },
      ]);
    }
    const payload = record.payload as Record<string, unknown>;
    const context = payload.context as Record<string, unknown>;
    const receipt = payload.receipt as Record<string, unknown>;
    const released: string[] = [...((receipt.released_communication_ids as string[] | undefined) ?? [])];
    const fresh = communicationIds.filter((id) => !released.includes(id));
    for (const id of fresh) {
      const comm = (context.communications as Array<Record<string, unknown>>)
        .find((c) => c.id === id);
      if (!comm) {
        throw problems.validation([
          { path: "/communication_id", code: "invalid", message: `unknown initiation communication ${id}` },
        ]);
      }
      const recipients = [...new Set((comm.stakeholder_ids as string[])
        .map((sid) => (context.stakeholders as Array<Record<string, unknown>>)
          .find((s) => s.id === sid)?.user_id)
        .filter((x): x is string => Boolean(x)))];
      for (const recipient of recipients) {
        await store.notify(record.id, recipient, String(comm.subject),
          `Initiation communication released: ${String(comm.subject)}`,
          "/pmo/initiation").catch(() => undefined);
      }
      released.push(id);
    }
    if (fresh.length) {
      await this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_communication_plan_save(${String(receipt.communication_plan_id)}::uuid, ${String(context.portfolio_id)}::uuid, ${`Initiation ${String(context.project_code)}`}::text, ${null}::text, ${"active"}::text, ${reason}::text, NULL::int) AS j`,
      );
      receipt.released_communication_ids = released;
      receipt.sends = true;
      const saved = await store.saveRecord({
        item: "PLC-072", kind: "initiation-context", id: record.id,
        title: record.title,
        payload: { ...payload, receipt },
        links: record.links as Array<Record<string, unknown>>,
        status: record.status, project: record.project_code,
      });
      return { context_record_id: record.id, version: saved.version,
        released_communication_ids: released, replayed: false };
    }
    return { context_record_id: record.id, version: record.version,
      released_communication_ids: released, replayed: true };
  }

  /** POST /pmo-features/initiation/communications/release */
  async releaseInitiationCommunication(auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(initiationCommunicationReleaseSchema, raw);
    return this.releaseInitiationCommunications(
      auth, b.context_record_id, [b.communication_id], b.reason);
  }

  /**
   * POST /pmo-features/initiation/context/:id/undo: undo a live
   * apply before any change decision — configuration drafts close,
   * the communication plan returns to draft and the context record
   * stops. A decided change is never undone here; reversing it is a
   * new change request.
   */
  async undoInitiationContext(auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(initiationContextUndoSchema, raw);
    const store = this.initiationStore();
    const record = await store.getRecord(parse(uuidSchema, id));
    if (record.kind !== "initiation-context") {
      throw problems.validation([
        { path: "/id", code: "invalid", message: "that record is not an initiation context" },
      ]);
    }
    const payload = record.payload as Record<string, unknown>;
    const receipt = payload.receipt as Record<string, unknown>;
    if (receipt.decision || receipt.undoable === false) {
      throw problems.validation([
        { path: "/undo", code: "invalid", message: "a decided initiation change cannot be undone; raise a new change request" },
      ]);
    }
    for (const recordId of Object.values((receipt.configuration_record_ids as Record<string, string> | undefined) ?? {})) {
      const item = await store.getRecord(recordId).catch(() => null);
      if (item && item.status === "open") {
        await store.transition(recordId, "closed", b.reason, { undone: true });
      }
    }
    const context = payload.context as Record<string, unknown>;
    await this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_plan_save(${String(receipt.communication_plan_id)}::uuid, ${String(context.portfolio_id)}::uuid, ${`Initiation ${String(context.project_code)}`}::text, ${null}::text, ${"draft"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
    const saved = await store.transition(record.id, "stopped", b.reason, { undone: true });
    return { context_record_id: record.id, version: saved.version, undone: true };
  }

  /** GET /pmo-features/programmes */
  async programmes(auth: AuthContext) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_programmes_json(${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/programmes */
  async createProgramme(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(programmeCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.manager_id ?? null}::uuid, ${b.status ?? "draft"}::text, ${b.lifecycle_stage ?? "initiating"}::text, ${b.reason}::text, NULL::int, ${b.sponsor_id ?? null}::uuid, ${b.benefits_owner_id ?? null}::uuid, ${b.description_en ?? null}::text, ${b.description_ar ?? null}::text, ${b.planned_start ?? null}::date, ${b.planned_end ?? null}::date, ${b.budget_amount ?? null}::numeric, ${b.budget_currency ?? null}::text) AS j`,
    );
  }

  /** GET /pmo-features/programmes/:id */
  async programme(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** PUT /pmo-features/programmes/:id */
  async updateProgramme(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(programmePutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.manager_id ?? null}::uuid, ${b.status}::text, ${b.lifecycle_stage}::text, ${b.reason}::text, ${version}::int, ${b.sponsor_id ?? null}::uuid, ${b.benefits_owner_id ?? null}::uuid, ${b.description_en ?? null}::text, ${b.description_ar ?? null}::text, ${b.planned_start ?? null}::date, ${b.planned_end ?? null}::date, ${b.budget_amount ?? null}::numeric, ${b.budget_currency ?? null}::text) AS j`,
    );
  }

  /** POST /pmo-features/programmes/:id/projects */
  async addProgrammeProject(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(programmeProjectSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_project_add(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/programmes/:id/projects/remove */
  async removeProgrammeProject(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(programmeProjectSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_project_remove(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/programmes/:id/rollup */
  async programmeRollup(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_programme_rollup(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo-features/dependencies?project_id= */
  async dependencies(auth: AuthContext, project: unknown) {
    const pid = project === undefined || project === null || project === "" ? null : parse(uuidSchema, project);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_dependencies_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** The permission-filtered active edges, the input to the one graph engine (#4028). */
  private async dependencyEdges(auth: AuthContext): Promise<ProjectDependencyEdge[]> {
    const r = await this.one<{ edges: ProjectDependencyEdge[] }>(
      this.db.tx.$queryRaw<{ j: { edges: ProjectDependencyEdge[] } }[]>`
        SELECT pmo_dependency_edges_json(${this.userId(auth)}::uuid) AS j`,
    );
    return r.edges;
  }

  /** A link that closes a cycle is refused by the graph engine, with the closed path named. */
  private async assertAcyclic(auth: AuthContext, candidate: ProjectDependencyEdge): Promise<void> {
    if ((candidate.status ?? "active") !== "active") return;
    const cycle = dependencyCycle(await this.dependencyEdges(auth), candidate);
    if (cycle) {
      throw problems.validation([
        { path: "/target_project_id", code: "cycle", message: `This dependency would close a cycle: ${cycle.join(" -> ")}` },
      ]);
    }
  }

  /** POST /pmo-features/dependencies */
  async createDependency(auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(dependencyCreateSchema, raw);
    await this.assertAcyclic(auth, {
      source_project_id: b.source_project_id, target_project_id: b.target_project_id,
      link_type: b.link_type, lag_days: b.lag_days ?? 0, status: b.status ?? "active",
    });
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_dependency_save(NULL::uuid, ${b.source_project_id}::uuid, ${b.target_project_id}::uuid, ${b.link_type}::text, ${b.lag_days ?? 0}::integer, ${b.status ?? "active"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** GET /pmo-features/dependencies/:id */
  async dependency(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_dependency_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** PUT /pmo-features/dependencies/:id */
  async updateDependency(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(dependencyPutSchema, raw);
    await this.assertAcyclic(auth, {
      id: parse(uuidSchema, id),
      source_project_id: b.source_project_id, target_project_id: b.target_project_id,
      link_type: b.link_type, lag_days: b.lag_days, status: b.status,
    });
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_dependency_save(${parse(uuidSchema, id)}::uuid, ${b.source_project_id}::uuid, ${b.target_project_id}::uuid, ${b.link_type}::text, ${b.lag_days}::integer, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /**
   * POST /pmo-features/dependencies/:id/propagate: the cross-project impact set is computed by
   * the one graph engine (bounded, cycle-safe); the database door only persists it.
   */
  async propagateDependency(auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    const dep = await this.one<{ source_project_id: string; target_project_id: string }>(
      this.db.tx.$queryRaw<{ j: { source_project_id: string; target_project_id: string } }[]>`
        SELECT pmo_project_dependency_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
    const edges = await this.dependencyEdges(auth);
    const downstream = crossProjectImpact(edges, dep.target_project_id)
      .filter((x) => x.project_id !== dep.source_project_id)
      .map((x) => ({ project_id: x.project_id, depth: x.depth + 1 }));
    const impacts = [{ project_id: dep.target_project_id, depth: 1 }, ...downstream];
    const recorded = await this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_dependency_impacts_record(${parse(uuidSchema, id)}::uuid, ${JSON.stringify(impacts)}::jsonb, ${b.reason}::text) AS j`,
    );
    const graph = analyseDependencies(edges);
    return { ...recorded, graph: { cycle: graph.cycle, order: graph.order, critical_path: graph.criticalPath, critical_length: graph.criticalLength } };
  }

  /** GET /pmo-features/dependencies/board?portfolio= */
  async dependencyBoard(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_dependency_board_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** GET /pmo-features/dependencies/:id/closure: the closure of the dependency's source project. */
  async dependencyClosure(auth: AuthContext, id: string) {
    const dep = await this.one<{ source_project_id: string }>(
      this.db.tx.$queryRaw<{ j: { source_project_id: string } }[]>`
        SELECT pmo_project_dependency_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
    const edges = await this.dependencyEdges(auth);
    const reached = crossProjectImpact(edges, dep.source_project_id);
    const graph = analyseDependencies(edges);
    return {
      project_id: dep.source_project_id,
      reached,
      total: reached.length,
      graph: { cycle: graph.cycle, order: graph.order, critical_path: graph.criticalPath, critical_length: graph.criticalLength },
    };
  }

  /** GET /pmo-features/change-boards?portfolio= */
  async changeBoards(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_boards_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/change-boards */
  async createChangeBoard(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(boardCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_board_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status ?? "active"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** POST /pmo-features/change-boards/:id/members */
  async saveCcbMember(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(ccbMemberSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ccb_member_save(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.role}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/changes?portfolio=&board=&project=&status= */
  async changes(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const status = typeof q.status === "string" && q.status !== "" ? q.status : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_requests_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${opt(q.board)}::uuid, ${opt(q.project)}::uuid, ${status}::text) AS j`,
    );
  }

  /** POST /pmo-features/changes */
  async createChange(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(changeCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_request_save(NULL::uuid, ${b.board_id}::uuid, ${b.portfolio_id}::uuid, ${b.programme_id ?? null}::uuid, ${b.project_id ?? null}::uuid, ${b.gate_code ?? null}::text, ${b.baseline_version_id ?? null}::uuid, ${b.title}::text, ${b.kind}::text, ${b.description}::text, ${JSON.stringify(b.impact_jsonb ?? [])}::jsonb, ${b.status ?? "draft"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** GET /pmo-features/changes/:id */
  async change(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_request_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** PUT /pmo-features/changes/:id */
  async updateChange(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(changePutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_request_save(${parse(uuidSchema, id)}::uuid, ${b.board_id}::uuid, ${b.portfolio_id}::uuid, ${b.programme_id ?? null}::uuid, ${b.project_id ?? null}::uuid, ${b.gate_code ?? null}::text, ${b.baseline_version_id ?? null}::uuid, ${b.title}::text, ${b.kind}::text, ${b.description}::text, ${JSON.stringify(b.impact_jsonb ?? [])}::jsonb, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo-features/changes/:id/decide */
  async decideChange(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(changeDecideSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_change_decide(${parse(uuidSchema, id)}::uuid, ${b.decision}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/changes/enforce (Kill/Hold enforcement, D-05) */
  async enforceGate(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(gateEnforceSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_enforce(${b.project_id}::uuid, ${b.gate_code}::text, ${b.decision}::text, ${b.change_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/changes/refreeze */
  async refreezeBaseline(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(baselineRefreezeSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_baseline_refreeze(${b.baseline_version_id}::uuid, ${b.change_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/change-log?portfolio= */
  async changeLog(auth: AuthContext, portfolio: unknown) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_change_log_json(${this.userId(auth)}::uuid, ${parse(uuidSchema, portfolio)}::uuid) AS j`,
    );
  }

  /**
   * POST /pmo-features/monte-carlo/runs: create the run, simulate it (seeded, one shared draw per
   * correlation group per iteration; actuals shrink the remaining likely days), store the distribution.
   */
  async createMonteCarloRun(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(monteCarloRunSchema, raw);
    const created = await this.one<{ id: string; seed: number }>(
      this.db.tx.$queryRaw<{ j: { id: string; seed: number } }[]>`
        SELECT pmo_monte_carlo_run_create(${b.portfolio_id}::uuid, ${b.iterations ?? 2000}::integer, ${b.confidence_pct ?? 80}::integer, ${b.seed ?? 1}::bigint, ${JSON.stringify(b.correlation ?? {})}::jsonb, ${JSON.stringify(b.inputs)}::jsonb, ${b.reason}::text) AS j`,
    );
    const rand = mulberry32(Number(created.seed));
    const days: number[] = [];
    const costs: number[] = [];
    const iterations = b.iterations ?? 2000;
    const groups = [...new Set(b.inputs.map((i: MonteCarloInput) => i.correlation_group ?? "default"))];
    for (let n = 0; n < iterations; n++) {
      const groupDraw = new Map(groups.map((g) => [g, rand()]));
      let totalDays = 0;
      let totalCost = 0;
      for (const input of b.inputs as MonteCarloInput[]) {
        const actuals = (input.actuals_jsonb ?? {}) as Record<string, unknown>;
        const progress = typeof actuals.progress_pct === "number" ? Math.min(1, Math.max(0, actuals.progress_pct)) : 0;
        const elapsed = typeof actuals.elapsed_days === "number" ? Math.max(0, actuals.elapsed_days) : 0;
        const remain = 1 - progress;
        const u = groupDraw.get(input.correlation_group ?? "default") ?? rand();
        totalDays +=
          elapsed +
          triangular(u, input.optimistic_days * remain, input.likely_days * remain, input.pessimistic_days * remain);
        totalCost += triangular(rand(), input.cost_low, input.cost_likely, input.cost_high);
      }
      days.push(totalDays);
      costs.push(totalCost);
    }
    days.sort((a, c) => a - c);
    costs.sort((a, c) => a - c);
    const confidence = b.confidence_pct ?? 80;
    const refDate = new Date();
    refDate.setDate(refDate.getDate() + Math.round(percentile(days, confidence)));
    const results = {
      p50_finish_days: Math.round(percentile(days, 50) * 100) / 100,
      p80_finish_days: Math.round(percentile(days, 80) * 100) / 100,
      p95_finish_days: Math.round(percentile(days, 95) * 100) / 100,
      p50_cost: Math.round(percentile(costs, 50) * 100) / 100,
      p80_cost: Math.round(percentile(costs, 80) * 100) / 100,
      p95_cost: Math.round(percentile(costs, 95) * 100) / 100,
      finish_date_p80: refDate.toISOString().slice(0, 10),
      basis: "seeded_simulation",
    };
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_monte_carlo_store(${created.id}::uuid, ${JSON.stringify(results)}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/monte-carlo/runs?portfolio= */
  async monteCarloRuns(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_monte_carlo_runs_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** GET /pmo-features/monte-carlo/runs/:id */
  async monteCarloRun(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_monte_carlo_run_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo-features/scenarios?portfolio= */
  async scenarios(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_scenarios_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/scenarios */
  async createScenario(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(scenarioCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_scenario_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status ?? "draft"}::text, ${b.what_if_scenario_id ?? null}::uuid, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** GET /pmo-features/scenarios/:id */
  async scenario(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_scenario_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** PUT /pmo-features/scenarios/:id */
  async updateScenario(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(scenarioPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_scenario_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status}::text, ${b.what_if_scenario_id ?? null}::uuid, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo-features/scenarios/:id/projects */
  async saveScenarioProject(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(scenarioProjectSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_scenario_project_save(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.funded ?? true}::boolean, ${b.funding_amount}::numeric, ${b.value_score}::numeric, ${b.note ?? null}::text, ${b.reason}::text) AS j`,
    );
  }

  /**
   * POST /pmo-features/scenarios/:id/optimize: the efficient frontier, greedy by value per funding unit
   * under the cap (must-fund is every funded project; an unfunded project is never chosen).
   */
  async optimizeScenario(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(optimizationStoreSchema, raw);
    const s = await this.one<{
      projects: { project_id: string; funded: boolean; funding_amount: number; value_score: number }[];
    }>(
      this.db.tx.$queryRaw<{ j: { projects: { project_id: string; funded: boolean; funding_amount: number; value_score: number }[] } }[]>`
        SELECT pmo_portfolio_scenario_json(${parse(uuidSchema, id)}::uuid, ${this.userId(_auth)}::uuid) AS j`,
    );
    const cap = b.budget_cap ?? null;
    const candidates = s.projects
      .filter((p) => p.funded)
      .map((p) => ({ ...p, ratio: p.funding_amount > 0 ? p.value_score / p.funding_amount : Number.POSITIVE_INFINITY }))
      .sort((a, c) => c.ratio - a.ratio || c.value_score - a.value_score);
    const frontier: { cost: number; value: number }[] = [];
    const chosen: string[] = [];
    let cost = 0;
    let value = 0;
    for (const p of candidates) {
      if (cap !== null && cost + p.funding_amount > cap) continue;
      cost += p.funding_amount;
      value += p.value_score;
      chosen.push(p.project_id);
      frontier.push({ cost: Math.round(cost * 100) / 100, value: Math.round(value * 100) / 100 });
    }
    const result = {
      frontier,
      chosen,
      chosen_funding: Math.round(cost * 100) / 100,
      chosen_value: Math.round(value * 100) / 100,
      budget_cap: cap,
      excluded: candidates.filter((p) => !chosen.includes(p.project_id)).map((p) => p.project_id),
    };
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_optimization_run_store(${parse(uuidSchema, id)}::uuid, ${b.method}::text, ${cap}::numeric, ${JSON.stringify(result)}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/optimization-runs/:id */
  async optimizationRun(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_optimization_run_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/capacity/allocations */
  async saveCapacityAllocation(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(capacityAllocationSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_capacity_allocation_save(${b.portfolio_id}::uuid, ${b.project_id}::uuid, ${b.user_id}::uuid, ${b.week_start}::date, ${b.hours}::numeric, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/capacity/heatmap?portfolio=&ref_date= */
  async capacityHeatmaps(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_capacity_heatmaps_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/capacity/heatmap/compute */
  async computeCapacityHeatmap(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000), portfolio_id: uuidSchema, ref_date: dateStringSchema.optional() }).strict(), raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_capacity_heatmap_compute(${b.portfolio_id}::uuid, ${this.refDate(b.ref_date)}::date, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/capacity/forecast */
  async createCapacityForecast(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(capacityForecastSchema, raw);
    const horizon = b.horizon_weeks ?? 8;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_resource_forecast_create(${b.portfolio_id}::uuid, ${horizon}::integer, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/capacity/forecasts?portfolio= */
  async capacityForecasts(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_resource_forecasts_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /**
   * POST /pmo-features/ai/forecasts/compute: the delay forecast extrapolates progress (elapsed days over
   * progress); with no progress there is no forecast. The cost forecast is always unavailable until the
   * finance carrier lands — no finance data on main to forecast from.
   */
  async computeAiForecast(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(aiForecastComputeSchema, raw);
    if (b.forecast_kind === "cost") {
      return this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_ai_forecast_save(${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, 'cost'::text, ${b.horizon_date}::date, NULL::numeric, 0::integer, 'unavailable_until_3872'::text, 'rules'::text, ${b.reason}::text) AS j`,
      );
    }
    const progress = b.progress_pct ?? null;
    const elapsed = b.elapsed_days ?? null;
    const planned = b.planned_duration_days ?? null;
    if (progress === null || progress <= 0 || elapsed === null || planned === null) {
      return this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
          SELECT pmo_ai_forecast_save(${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, 'delay'::text, ${b.horizon_date}::date, NULL::numeric, 0::integer, 'unavailable_no_progress'::text, 'rules'::text, ${b.reason}::text) AS j`,
      );
    }
    const total = elapsed / (progress / 100);
    const delay = Math.round((total - planned) * 100) / 100;
    const confidence = Math.min(90, Math.round(30 + progress * 0.6));
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_forecast_save(${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, 'delay'::text, ${b.horizon_date}::date, ${delay}::numeric, ${confidence}::integer, 'progress_extrapolation'::text, 'rules'::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/ai/forecasts (a forecast computed elsewhere, stored with its basis) */
  async saveAiForecast(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(aiForecastSaveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_forecast_save(${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.forecast_kind}::text, ${b.horizon_date}::date, ${b.predicted_value}::numeric, ${b.confidence_pct}::integer, ${b.basis}::text, ${b.method ?? "rules"}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/ai/forecasts?portfolio=&project=&kind= */
  async aiForecasts(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const kind = typeof q.kind === "string" && q.kind !== "" ? q.kind : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_forecasts_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${opt(q.project)}::uuid, ${kind}::text) AS j`,
    );
  }

  /** POST /pmo-features/ai/next-actions */
  async createAiNextAction(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(aiNextActionCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_next_action_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.action}::text, ${b.priority}::text, ${b.rationale}::text, 'open'::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** GET /pmo-features/ai/next-actions?portfolio=&status= */
  async aiNextActions(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const status = typeof q.status === "string" && q.status !== "" ? q.status : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_next_actions_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${status}::text) AS j`,
    );
  }

  /** PUT /pmo-features/ai/next-actions/:id */
  async updateAiNextAction(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(aiNextActionPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_next_action_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.action}::text, ${b.priority}::text, ${b.rationale}::text, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /**
   * POST /pmo-features/ai/assistant: the PMO assistant. It composes its answer from live portfolio data
   * (programmes, open next actions, latest forecasts) and records the turn as an assist link — which is
   * also where the assistant toggle is enforced. No live AI call is made here; when an ask call id is
   * supplied, the turn links to that #3799 ask call.
   */
  async aiAssistant(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(aiAssistantSchema, raw);
    const [programmes, actions, forecasts] = await Promise.all([
      this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_programmes_json(${this.userId(_auth)}::uuid) AS j`,
      ),
      this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_ai_next_actions_json(${this.userId(_auth)}::uuid, ${b.portfolio_id}::uuid, 'open'::text) AS j`,
      ),
      this.one<Record<string, unknown>>(
        this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_ai_forecasts_json(${this.userId(_auth)}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, NULL::text) AS j`,
      ),
    ]);
    const promptRef = `pmo-assistant:${b.portfolio_id.slice(0, 8)}:${b.question.slice(0, 40)}`;
    const link = await this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_assist_link(${b.ask_call_id ?? null}::uuid, 'assistant'::text, ${promptRef}::text, ${b.reason}::text) AS j`,
    );
    const summary = [
      `Question: ${b.question}`,
      `Programmes in view: ${(programmes.total as number) ?? 0}.`,
      `Open next actions: ${(actions.total as number) ?? 0}.`,
      `Stored forecasts: ${(forecasts.total as number) ?? 0}.`,
      `Assistant basis: ${(link.basis as string) ?? "unlinked_until_3799"} — no live model call is made by this bundle.`,
    ].join(" ");
    return { summary, prompt_ref: promptRef, link };
  }

  /** POST /pmo-features/ai/assist-links */
  async linkAiAssist(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(aiAssistLinkSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_ai_assist_link(${b.ask_call_id ?? null}::uuid, ${b.feature}::text, ${b.prompt_ref}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/stakeholders?portfolio=&project= */
  async stakeholders(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_stakeholders_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${opt(q.project)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/stakeholders */
  async createStakeholder(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(stakeholderCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_stakeholder_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.name}::text, ${b.role}::text, ${b.influence}::integer, ${b.interest}::integer, ${b.contact_note ?? null}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo-features/stakeholders/:id */
  async updateStakeholder(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(stakeholderPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_stakeholder_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.name}::text, ${b.role}::text, ${b.influence}::integer, ${b.interest}::integer, ${b.contact_note ?? null}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** GET /pmo-features/stakeholder-map?portfolio= */
  async stakeholderMap(auth: AuthContext, portfolio: unknown) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_stakeholder_map_json(${this.userId(auth)}::uuid, ${parse(uuidSchema, portfolio)}::uuid) AS j`,
    );
  }

  /** GET /pmo-features/communication-plans?portfolio= */
  async commsPlans(auth: AuthContext, portfolio: unknown) {
    const pid = portfolio === undefined || portfolio === null || portfolio === "" ? null : parse(uuidSchema, portfolio);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_plans_json(${this.userId(auth)}::uuid, ${pid}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/communication-plans */
  async createCommsPlan(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(commsPlanCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_plan_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status ?? "draft"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo-features/communication-plans/:id */
  async updateCommsPlan(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(commsPlanPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_plan_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo-features/communication-plans/:id/items */
  async createCommsItem(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(commsItemSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_communication_item_save(${parse(uuidSchema, id)}::uuid, ${b.audience}::text, ${b.channel}::text, ${b.cadence}::text, ${b.report_ref ?? null}::text, ${b.next_due ?? null}::date, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/audit-packages?portfolio=&kind= */
  async auditPackages(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const kind = typeof q.kind === "string" && q.kind !== "" ? q.kind : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_audit_packages_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${kind}::text) AS j`,
    );
  }

  /** POST /pmo-features/audit-packages */
  async buildAuditPackage(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(auditPackageBuildSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_audit_package_build(${b.portfolio_id}::uuid, ${b.kind}::text, ${b.period_start}::date, ${b.period_end}::date, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/audit-packages/:id */
  async auditPackage(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_audit_package_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/audit-packages/:id/seal */
  async sealAuditPackage(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_audit_package_seal(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/gate-evidence?gate_code=&project=&site= */
  async gateEvidence(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const gate = typeof q.gate_code === "string" && q.gate_code !== "" ? q.gate_code : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_evidence_json(${this.userId(auth)}::uuid, ${gate}::text, ${opt(q.project)}::uuid, ${opt(q.site)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/gate-evidence */
  async saveGateEvidence(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(gateEvidenceSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_gate_evidence_save(${b.gate_code}::text, ${b.site_id ?? null}::uuid, ${b.project_id ?? null}::uuid, ${b.document_file_id}::uuid, ${b.kind ?? "evidence"}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/controlled-documents?portfolio=&gate_code=&status= */
  async controlledDocuments(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const gate = typeof q.gate_code === "string" && q.gate_code !== "" ? q.gate_code : null;
    const status = typeof q.status === "string" && q.status !== "" ? q.status : null;
    const payload = await this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_controlled_documents_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${gate}::text, ${status}::text) AS j`,
    );
    // One documents / e-sign vocabulary (#4028): each controlled document is
    // named by its slot:<uuid> reference from engines/document-esign.
    return withControlledDocumentRefs(payload);
  }

  /** POST /pmo-features/controlled-documents */
  async createControlledDocument(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(controlledDocumentCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_controlled_document_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.document_file_id}::uuid, ${b.control_status ?? "draft"}::text, ${b.gate_code ?? null}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo-features/controlled-documents/:id */
  async updateControlledDocument(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(controlledDocumentPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_controlled_document_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.document_file_id}::uuid, ${b.control_status}::text, ${b.gate_code ?? null}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** GET /pmo-features/roadmap?portfolio= */
  async roadmap(auth: AuthContext, portfolio: unknown) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_json(${this.userId(auth)}::uuid, ${parse(uuidSchema, portfolio)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/roadmap/items */
  async createRoadmapItem(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(roadmapItemCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_item_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.milestone}::text, ${b.planned_date}::date, ${b.kind ?? "milestone"}::text, ${b.sort_order ?? 0}::integer, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo-features/roadmap/items/:id */
  async updateRoadmapItem(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(roadmapItemPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_item_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.milestone}::text, ${b.planned_date}::date, ${b.kind}::text, ${b.sort_order ?? 0}::integer, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo-features/roadmap/scenarios */
  async createRoadmapScenario(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(roadmapScenarioSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_scenario_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.name_en}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** POST /pmo-features/roadmap/scenarios/:id/moves */
  async saveRoadmapMove(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(roadmapMoveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_move_save(${parse(uuidSchema, id)}::uuid, ${b.roadmap_item_id}::uuid, ${b.new_date}::date, ${b.move_reason}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/roadmap/scenarios/:id/apply */
  async applyRoadmapScenario(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_roadmap_scenario_apply(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/lessons?portfolio=&project=&source_kind= */
  async lessons(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    const kind = typeof q.source_kind === "string" && q.source_kind !== "" ? q.source_kind : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lessons_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${opt(q.project)}::uuid, ${kind}::text) AS j`,
    );
  }

  /** POST /pmo-features/lessons */
  async createLesson(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(lessonCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lesson_save(NULL::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.source_kind}::text, ${b.source_ref}::text, ${b.title}::text, ${b.body}::text, ${b.category ?? "general"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo-features/lessons/:id */
  async updateLesson(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.admin();
    const version = parseIfMatch(ifMatch);
    const b = parse(lessonPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lesson_save(${parse(uuidSchema, id)}::uuid, ${b.portfolio_id}::uuid, ${b.project_id ?? null}::uuid, ${b.source_kind}::text, ${b.source_ref}::text, ${b.title}::text, ${b.body}::text, ${b.category ?? "general"}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo-features/lessons/:id/suggest */
  async suggestLesson(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(lessonSuggestSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lesson_suggest(${parse(uuidSchema, id)}::uuid, ${b.project_id}::uuid, ${b.suggestion}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo-features/lessons/suggestions/:id/status */
  async setLessonSuggestionStatus(_auth: AuthContext, id: string, raw: unknown) {
    await this.admin();
    const b = parse(lessonSuggestionStatusSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lesson_suggestion_set_status(${parse(uuidSchema, id)}::uuid, ${b.status}::text, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/lessons/required?project=&gate_code=&kind= */
  async lessonRequired(auth: AuthContext, q: Record<string, unknown>) {
    const kind = typeof q.kind === "string" && q.kind !== "" ? q.kind : "gate";
    const gate = typeof q.gate_code === "string" && q.gate_code !== "" ? q.gate_code : null;
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_lesson_required(${parse(uuidSchema, q.project)}::uuid, ${gate}::text, ${kind}::text) AS j`,
    );
  }

  /** POST /pmo-features/benefits/rollup */
  async computeBenefitsRollup(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(benefitsRollupComputeSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefits_rollup_compute(${b.portfolio_id}::uuid, ${b.goal_id ?? null}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/benefits/rollup?portfolio=&goal= */
  async benefitsRollup(auth: AuthContext, q: Record<string, unknown>) {
    const opt = (v: unknown) => (v === undefined || v === null || v === "" ? null : parse(uuidSchema, v));
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefits_rollup_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${opt(q.goal)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/comments */
  async linkComment(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(commentLinkSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_comment_link_save(${b.comment_id}::uuid, ${b.record_type}::text, ${b.record_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** GET /pmo-features/comments?record_type=&record_id= */
  async comments(auth: AuthContext, q: Record<string, unknown>) {
    const recordType = typeof q.record_type === "string" ? q.record_type : "";
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_comments_json(${this.userId(auth)}::uuid, ${recordType}::text, ${parse(uuidSchema, q.record_id)}::uuid) AS j`,
    );
  }

  /** POST /pmo-features/portal/grants */
  async savePortalGrant(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(portalGrantSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portal_grant_save(${b.portfolio_id}::uuid, ${b.user_id}::uuid, ${b.role}::text, ${JSON.stringify(b.scope_jsonb ?? {})}::jsonb, ${b.expires_at ?? null}::timestamptz, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** GET /pmo-features/portal/view?portfolio= (read-only; a grant admits reads only) */
  async portalView(auth: AuthContext, portfolio: unknown) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portal_view_json(${this.userId(auth)}::uuid, ${parse(uuidSchema, portfolio)}::uuid) AS j`,
    );
  }

  // --- PMO governance (9922): delegation limits, tolerances, NPV/IRR, red narrative ---
  async governanceSettings() {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_governance_settings_state() AS j`);
  }
  async saveGovernanceSettings(_auth: AuthContext, raw: unknown) {
    await this.admin();
    const b = parse(governanceSettingsSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT admin_set_pmo_governance_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async governance() {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT pmo_governance_json() AS j`);
  }
  async saveGovernance(_auth: AuthContext, kind: string, raw: unknown) {
    await this.admin();
    const b = parse(governanceSaveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_governance_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
  }
  async delegationCheck(q: Record<string, unknown>) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_delegation_check(${String(q.role ?? '')}::text, ${typeof q.holder_id === 'string' ? q.holder_id : null}::uuid,
          ${String(q.category ?? 'expenditure')}::text, ${Number(q.amount ?? 0)}::numeric, ${String(q.currency ?? 'USD')}::text) AS j`);
  }
  async toleranceCheck(q: Record<string, unknown>) {
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_tolerance_check(${String(q.scope_kind ?? 'project')}::text, ${String(q.scope_ref ?? '')}::text,
          ${String(q.dimension ?? 'cost')}::text,
          ${q.variance_pct === undefined ? null : Number(q.variance_pct)}::numeric,
          ${q.variance_days === undefined ? null : Number(q.variance_days)}::int) AS j`);
  }

  // --- Pure-rules assess doors (compute-only; nothing is written) ---
  // Each door below wires one pure rules module of this carrier into its
  // owning service, behind the same dashboard gate as the settings read.
  // The body supplies figures only; it cannot widen settings, approve,
  // pay or award anything.

  /** POST /pmo-features/governance/assess: NPV/IRR/payback, delegation,
   * tolerance and red-narrative rules over caller-supplied figures. */
  async assessGovernanceRules(auth: AuthContext, raw: unknown) {
    const num = z.number().finite();
    const b = parse(z.object({
      finance: z.object({
        cash_flows: z.array(z.object({ period: num, amount: num }).strict()).max(1000),
        discount_rate_pct: num,
      }).strict().optional(),
      delegation: z.object({
        limit: z.object({
          limit_amount: num,
          requires_second_approval_above: num.nullable(),
        }).strict().nullable(),
        amount: num,
      }).strict().optional(),
      tolerance: z.object({
        variance_pct: num.nullable(), tolerance_pct: num.nullable(),
        variance_days: num.nullable(), tolerance_days: num.nullable(),
      }).strict().optional(),
      red_narrative: z.object({
        rag: z.record(z.string(), z.string().nullable()),
        narrative: z.string().max(20000),
        recovery_plan: z.string().max(20000),
        decision_needed: z.string().max(20000),
        min_chars: z.number().int().min(0).max(10000),
      }).strict().optional(),
    }).strict(), raw);
    await this.settings(auth);
    return {
      ...(b.finance ? {
        finance: {
          npv: npv(b.finance.cash_flows, b.finance.discount_rate_pct),
          irr_pct: irr(b.finance.cash_flows),
          payback_periods: paybackPeriods(b.finance.cash_flows),
        },
      } : {}),
      ...(b.delegation ? { delegation: delegationDecision(b.delegation.limit, b.delegation.amount) } : {}),
      ...(b.tolerance ? {
        within_tolerance: withinTolerance(
          b.tolerance.variance_pct, b.tolerance.tolerance_pct,
          b.tolerance.variance_days, b.tolerance.tolerance_days),
      } : {}),
      ...(b.red_narrative ? {
        red_narrative_errors: redNarrativeErrors(
          b.red_narrative.rag, b.red_narrative.narrative,
          b.red_narrative.recovery_plan, b.red_narrative.decision_needed,
          b.red_narrative.min_chars),
      } : {}),
    };
  }

  /** POST /pmo-features/settings-defaults/assess: audit section switches
   * against the reviewed defaults classification. */
  async assessSettingsDefaults(auth: AuthContext, raw: unknown) {
    const b = parse(z.object({
      sections: z.record(z.string(), z.boolean()),
      admin_activated: z.array(z.string().min(1).max(120)).max(1000).optional(),
    }).strict(), raw);
    await this.settings(auth);
    const adminActivated = b.admin_activated ?? [];
    return {
      review: SETTINGS_DEFAULT_REVIEW,
      audit: auditSettingsDefaults(b.sections, adminActivated),
      errors: settingsDefaultErrors(b.sections, adminActivated),
    };
  }

  /** POST /pmo-features/value-control/assess: value economics, early
   * warning, health index, control tower, infra readiness and
   * reprioritization proposals (human approval always required). */
  async assessValueControl(auth: AuthContext, raw: unknown) {
    const num = z.number().finite();
    const b = parse(z.object({
      value: z.object({
        total_benefit: num, total_cost: num,
        weekly_benefit: num, delay_weeks: num,
        fixed_penalty: num.optional(),
        planned_benefit: num, realised_benefit: num,
      }).strict().optional(),
      early_warning: z.object({
        spi: num.nullable(), forecastSlipDays: num.nullable(),
        costOverrunPct: num.nullable(), dqScore: num.nullable(),
        openCriticalRisks: z.number().int().min(0),
      }).strict().optional(),
      health: z.array(z.object({
        key: z.enum(["schedule", "cost", "scope", "risk", "quality"]),
        score: num.min(0).max(100).nullable(), weight: num.min(0),
      }).strict()).max(100).optional(),
      tower: z.object({
        now: z.string().min(1).max(64),
        exceptions: z.array(z.object({
          id: z.string().min(1).max(200),
          owner_id: z.string().max(200).nullable(),
          raised_at: z.string().min(1).max(64),
          acknowledged_at: z.string().max(64).nullable(),
          resolved_at: z.string().max(64).nullable(),
          escalation_level: z.number().int().min(0),
        }).strict()).max(1000),
      }).strict().optional(),
      infra_readiness: z.object({
        grid_power_ready: z.boolean().nullable(),
        optical_fiber_ready: z.boolean().nullable(),
        hoto_complete: z.boolean().nullable(),
        waiver: z.object({
          approved_by: z.string().max(200), reason: z.string().max(2000),
        }).strict().nullable(),
      }).strict().optional(),
      reprioritization: z.array(z.object({
        id: z.string().min(1).max(200),
        current_rank: z.number().int().min(1),
        value_score: num, previous_value_score: num,
      }).strict()).max(1000).optional(),
    }).strict(), raw);
    await this.settings(auth);
    const tower = b.tower;
    const roi = b.value ? roiPct(b.value.total_benefit, b.value.total_cost) : null;
    return {
      settings: VALUE_CONTROL_SETTINGS,
      ...(b.value ? {
        value: {
          roi_pct: roi,
          cost_of_delay: costOfDelay({
            weeklyBenefit: b.value.weekly_benefit,
            delayWeeks: b.value.delay_weeks,
            fixedPenalty: b.value.fixed_penalty,
          }),
          benefits_leakage: benefitsLeakage(b.value.planned_benefit, b.value.realised_benefit),
          value_score: valueScore({
            roiPct: roi,
            weeklyCostOfDelay: b.value.weekly_benefit,
            weeklyBenefit: b.value.weekly_benefit,
          }),
        },
      } : {}),
      ...(b.early_warning ? { early_warning: earlyWarning(b.early_warning) } : {}),
      ...(b.health ? { health_index: healthIndex(b.health) } : {}),
      ...(tower ? {
        tower: {
          states: tower.exceptions.map((e) => ({ id: e.id, ...towerExceptionState(e, tower.now) })),
          owner_gaps: towerOwnerGaps(tower.exceptions),
        },
      } : {}),
      ...(b.infra_readiness ? { infra_readiness: infraReadinessGate(b.infra_readiness) } : {}),
      ...(b.reprioritization ? { reprioritization_proposals: reprioritizationProposals(b.reprioritization) } : {}),
    };
  }

  /** POST /pmo-features/ai-sector/assess: AI-06 contracts, AI-09
   * scheduling/resources/risk and AI-10 finance rules. Proposals only;
   * no approval, payment or award is ever automatic. */
  async assessAiSector(auth: AuthContext, raw: unknown) {
    const num = z.number().finite();
    const clause = z.object({
      key: z.string().max(200),
      kind: z.enum(["party", "value", "date", "obligation", "penalty", "renewal", "termination"]),
      value: z.string().max(5000),
      amount: num.nullable().optional(),
      date: z.string().max(64).nullable().optional(),
      confidence: num,
      citation: z.object({
        document_id: z.string().max(200),
        page: z.number().int(),
        paragraph: z.string().max(2000),
      }).strict().nullable(),
      status: z.enum(["proposed", "approved", "rejected"]),
    }).strict();
    const sectorTask = z.object({
      id: z.string().min(1).max(200),
      start_day: num, duration_days: num,
      resource_id: z.string().max(200).nullable().optional(),
      required_skill: z.string().max(200).nullable().optional(),
    }).strict();
    const dependency = z.object({
      from: z.string().min(1).max(200), to: z.string().min(1).max(200),
      lag_days: num.optional(),
    }).strict();
    const doc = z.object({
      id: z.string().min(1).max(200), amount: num, quantity: num,
    }).strict().nullable();
    const b = parse(z.object({
      clauses: z.object({
        items: z.array(clause).max(1000),
        now: z.string().min(1).max(64).optional(),
        within_days: z.number().int().min(0).max(3650).optional(),
      }).strict().optional(),
      clause_versions: z.object({
        before: z.array(clause).max(1000), after: z.array(clause).max(1000),
      }).strict().optional(),
      schedule: z.object({
        tasks: z.array(sectorTask).max(1000),
        dependencies: z.array(dependency).max(5000),
        blackout_days: z.array(num).max(10000).optional(),
        what_if: z.object({
          task_id: z.string().min(1).max(200), extra_days: num,
        }).strict().optional(),
      }).strict().optional(),
      resources: z.object({
        tasks: z.array(sectorTask).max(1000),
        pools: z.array(z.object({
          id: z.string().min(1).max(200),
          capacity: z.number().int().min(0),
          skills: z.array(z.string().max(200)).max(1000),
        }).strict()).max(1000),
      }).strict().optional(),
      risk_signals: z.array(z.object({
        code: z.string().min(1).max(200),
        record_id: z.string().max(200), weight: num,
      }).strict()).max(1000).optional(),
      root_causes: z.array(z.object({
        code: z.string().min(1).max(200),
        evidence_record_ids: z.array(z.string().max(200)).max(1000),
      }).strict()).max(1000).optional(),
      budget: z.object({ budget: num, actual: num }).strict().optional(),
      three_way: z.object({
        order: doc, receipt: doc, invoice: doc, tolerance_pct: num.optional(),
      }).strict().optional(),
      procurement: z.object({
        invoices: z.array(z.object({
          id: z.string().min(1).max(200),
          supplier_id: z.string().min(1).max(200),
          number: z.string().max(200), amount: num,
          date: z.string().min(1).max(64),
        }).strict()).max(5000),
        approval_threshold: num.optional(),
      }).strict().optional(),
      bids: z.object({
        items: z.array(z.object({
          bidder_id: z.string().min(1).max(200),
          price: num, quality_score: num, delivery_days: num,
        }).strict()).max(1000),
        weights: z.object({ price: num, quality: num, delivery: num }).strict().optional(),
      }).strict().optional(),
      contractor_scorecard: z.object({
        contractor_id: z.string().min(1).max(200),
        metric_definition_version: z.string().min(1).max(200),
        qc_pass: num, qc_total: num, on_time: num, milestones: num,
        documents_complete: num, documents_required: num,
        record_ids: z.array(z.string().max(200)).max(1000),
      }).strict().optional(),
    }).strict(), raw);
    await this.settings(auth);
    return {
      settings: PMO_AI_SECTOR_SETTINGS,
      ...(b.clauses ? {
        clauses: {
          extraction_errors: b.clauses.items.map((c) => ({ key: c.key, errors: clauseExtractionErrors(c) })),
          contradictions: clauseContradictions(b.clauses.items),
          ...(b.clauses.now ? {
            obligation_alerts: obligationAlertsDue(b.clauses.items, b.clauses.now, b.clauses.within_days),
          } : {}),
        },
      } : {}),
      ...(b.clause_versions ? {
        clause_versions: compareClauseVersions(b.clause_versions.before, b.clause_versions.after),
      } : {}),
      ...(b.schedule ? {
        schedule: {
          breaches: scheduleConstraintBreaches(
            b.schedule.tasks, b.schedule.dependencies, b.schedule.blackout_days ?? []),
          critical_path_days: criticalPathDays(b.schedule.tasks, b.schedule.dependencies),
          ...(b.schedule.what_if ? {
            what_if: whatIfDelay(
              b.schedule.tasks, b.schedule.dependencies,
              b.schedule.what_if.task_id, b.schedule.what_if.extra_days),
          } : {}),
        },
      } : {}),
      ...(b.resources ? { resource_conflicts: resourceConflicts(b.resources.tasks, b.resources.pools) } : {}),
      ...(b.risk_signals ? { risk_early_warning: riskEarlyWarning(b.risk_signals) } : {}),
      ...(b.root_causes ? { root_cause_hypotheses: rootCauseHypotheses(b.root_causes) } : {}),
      ...(b.budget ? { budget_variance: budgetVariance(b.budget.budget, b.budget.actual) } : {}),
      ...(b.three_way ? {
        three_way_match: threeWayMatch(
          b.three_way.order, b.three_way.receipt, b.three_way.invoice, b.three_way.tolerance_pct),
      } : {}),
      ...(b.procurement ? {
        procurement_anomalies: procurementAnomalies(b.procurement.invoices, {
          price_outlier_pct: PMO_AI_SECTOR_SETTINGS.finance.price_outlier_pct,
          split_order_window_days: PMO_AI_SECTOR_SETTINGS.finance.split_order_window_days,
          approval_threshold: b.procurement.approval_threshold ?? Number.POSITIVE_INFINITY,
        }),
      } : {}),
      ...(b.bids ? { bid_ranking: compareBids(b.bids.items, b.bids.weights) } : {}),
      ...(b.contractor_scorecard ? { contractor_scorecard: contractorScorecard(b.contractor_scorecard) } : {}),
    };
  }

  /** POST /pmo-features/ai-scheduling/assess: AI-09.01 constraint-checked
   * schedule proposals, AI-09.03 resource conflicts and AI-09.05 risk
   * linkage. A proposal never edits an approved plan. */
  async assessAiScheduling(auth: AuthContext, raw: unknown) {
    const num = z.number().finite();
    const b = parse(z.object({
      schedule: z.object({
        tasks: z.array(z.object({
          key: z.string().min(1).max(200),
          start: z.string().min(1).max(64), end: z.string().min(1).max(64),
          depends_on: z.array(z.string().max(200)).max(1000),
          resource: z.string().min(1).max(200), units: num,
          site: z.string().max(200).optional(),
        }).strict()).max(1000),
        constraints: z.object({
          resource_capacity: z.record(z.string(), num),
          non_working_days: z.array(z.string().max(64)).max(10000),
          site_windows: z.record(z.string(), z.object({
            from: z.string().min(1).max(64), to: z.string().min(1).max(64),
          }).strict()).optional(),
        }).strict(),
      }).strict().optional(),
      resources: z.object({
        bookings: z.array(z.object({
          resource: z.string().min(1).max(200),
          task: z.string().min(1).max(200),
          start: z.string().min(1).max(64), end: z.string().min(1).max(64),
          units: num, skill_required: z.string().max(200).optional(),
        }).strict()).max(5000),
        profiles: z.array(z.object({
          resource: z.string().min(1).max(200), capacity: num,
          skills: z.array(z.string().max(200)).max(1000),
        }).strict()).max(1000),
      }).strict().optional(),
      risk_link: z.object({
        risk_key: z.string().min(1).max(200),
        linked: z.array(z.object({
          kind: z.enum(["task", "contract", "site"]),
          id: z.string().min(1).max(200),
        }).strict()).max(1000),
        signals: z.array(z.string().max(500)).max(1000),
        owner: z.string().max(200).optional(),
        due: z.string().max(64).optional(),
      }).strict().optional(),
    }).strict(), raw);
    await this.settings(auth);
    return {
      defaults: AI_SCHEDULING_DEFAULTS,
      ...(b.schedule ? { schedule: checkSchedule(b.schedule.tasks, b.schedule.constraints) } : {}),
      ...(b.resources ? {
        resource_conflicts: schedulingResourceConflicts(b.resources.bookings, b.resources.profiles),
      } : {}),
      ...(b.risk_link ? {
        risk_link: {
          errors: validateRiskLink(b.risk_link),
          ...(b.risk_link.owner && b.risk_link.due
            ? { follow_up_draft: followUpDraft(b.risk_link, b.risk_link.owner, b.risk_link.due) }
            : {}),
        },
      } : {}),
    };
  }

}

