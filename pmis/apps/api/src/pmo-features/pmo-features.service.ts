import { Injectable } from "@nestjs/common";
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
  CHANGE_AUTOMATION_DEFAULTS,
} from "./initiation-stakeholder-configuration-rules";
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
  boardPutSchema,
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
  initiationContextAssessSchema,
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
    return this.one<Record<string, unknown>>(
      this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
        SELECT pmo_controlled_documents_json(${this.userId(auth)}::uuid, ${opt(q.portfolio)}::uuid, ${gate}::text, ${status}::text) AS j`,
    );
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

}

