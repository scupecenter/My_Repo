import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { DoorService } from '../platform/db-door';
import {
  actualsSummarySchema,
  approveSchema,
  baselineVersionSchema,
  baselineVersionsResponseSchema,
  closeSchema,
  costSaveSchema,
  countersSchema,
  createDraftSchema,
  entrySaveSchema,
  evmAvailabilitySchema,
  evmStatusSchema,
  financialPeriodMatchSchema,
  financialPeriodsResponseSchema,
  financialPeriodSchema,
  matchSchema,
  periodMatchQuerySchema,
  periodSaveSchema,
  personRateSchema,
  pmoBaselineStatusSchema,
  rateSaveSchema,
  rollupResponseSchema,
  rollupSchema,
  scenarioCreateSchema,
  scenarioLinkSchema,
  scenariosResponseSchema,
  scenarioSchema,
  scenarioStatusSchema,
  taskProgressSchema,
  plcToleranceAssessSchema,
  plcToleranceSettingsSaveSchema,
  plcGovernanceAssessSchema,
  plcGovernanceSettingsSaveSchema,
  plcDecisionOpenSchema,
  plcDecisionVoteSchema,
  plcDelegationCreateSchema,
  plcAlternateCreateSchema,
  plcRevocationCreateSchema,
  plcReasonSchema,
  plcDeviationOpenSchema,
  plcDeviationSettleSchema,
  plcBudgetCreateSchema,
  plcReserveDrawdownSchema,
  plcGovernanceLayerResolveSchema,
  plcBusinessCaseFinanceAssessSchema,
} from "./pmo-baseline.schema";
import {
  assessPlcBudget, assessPlcBusinessCaseFinance, assessPlcReserveDrawdown,
  assessPlcToleranceFromSettings,
  type PlcBudget, type PlcToleranceSettings,
} from "./plc-finance";
import {
  assessPlcGovernanceFromSettings,
  resolvePlcGovernanceLayer,
  resolvePlcResponsibility,
  type PlcGovernanceSettings,
  type PlcGovernanceVote,
} from "./plc-governance";
import {
  plcDecisionAcceptsVote,
  plcDecisionStatusFromVerdict,
  plcDeviationSettleRefusal,
  plcDeviationStatus,
  plcEscalationDue,
  plcVoteRecorderRefusal,
} from "./plc-governance-lifecycle";
import {
  pmiUncertaintySettings, simulateUncertainty, type PmiUncertaintySettings,
} from "./pmi-uncertainty.rules";
import {
  AI_PROCUREMENT_DEFAULTS, duplicateInvoices, threeWayMatch,
} from "./ai-procurement-match.rules";
import {
  CAN_EXECUTE, ORCHESTRATION_DEFAULTS, orchestrationMissing,
  type OrchestrationSettings,
} from "./project-orchestration.rules";

const uuidSchema = z.string().uuid();

/**
 * PMO bundle J-3 (migrations 9680-9686): the baseline and measurement API. One thin service over
 * the guarded database writers: the chosen baseline writer with a cut-off date, planned costs and
 * cost matching, earned value behind its validity gate, financial periods, the "unavailable"
 * state, the timesheet actuals feed, the shared scenario identity, settings and counters. Reads of
 * the Settings page need admin.settings view; the per-site reads (earned value, progress, actuals)
 * need sites view in the site's region, and the database re-checks the region. Writes are gated
 * inside the database functions (System Admin, reason, audited); approve, cost matching and period
 * close additionally require a fresh step-up. Earned value is never a misleading zero: when its
 * inputs are missing the status is 'unavailable' with reasons. Nothing here activates JOBS, SMTP
 * or VAPID, and nothing here caps projects: the rollup takes any number of project ids.
 */
@Injectable()
export class PmoBaselineService extends DoorService {
  constructor(
    db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {
    super(db);
  }


  /**
   * GET /pmo-baseline/orchestration/readiness/:project_id (999715, item 19):
   * the signed-in readiness door (project membership or System Admin in
   * SQL) plus the pure rules mirror naming the same missing links, so the
   * rules file is production-wired, not test-only. Read only;
   * can_execute stays hard false.
   */
  async orchestrationReadiness(projectId: string) {
    const id = parse(uuidSchema, projectId);
    const r = (await this.callJ(
      Prisma.sql`SELECT project_orchestration_readiness_json(${id}::uuid) AS j`,
    )) as {
      enabled?: boolean; ready?: boolean; missing?: string[];
      settings?: Record<string, unknown>;
      checks?: {
        plc_package?: boolean; initiation_plans?: Record<string, boolean>;
        wbs_nodes?: number; wbs_dictionary_missing?: number;
        stage_gates?: Record<string, boolean>; steering?: boolean;
      };
    };
    const s = r.settings ?? {};
    const settings: OrchestrationSettings = {
      enabled: s.enabled === true,
      requirePlcPackage: s.require_plc_package !== false,
      requireInitiationPlans: s.require_initiation_plans !== false,
      requireWbs: s.require_wbs !== false,
      requireWbsDictionary: s.require_wbs_dictionary !== false,
      requireStageGates: s.require_stage_gates !== false,
      requireSteering: s.require_steering !== false,
    };
    const checks = r.checks ?? {};
    const missing = orchestrationMissing({
      plcPackage: checks.plc_package === true,
      initiationPlans: checks.initiation_plans ?? {},
      wbsNodes: Number(checks.wbs_nodes ?? 0),
      wbsDictionaryMissing: Number(checks.wbs_dictionary_missing ?? 0),
      stageGates: checks.stage_gates ?? {},
      steering: checks.steering === true,
    }, settings.enabled ? settings : ORCHESTRATION_DEFAULTS);
    return {
      ...r,
      enabled: settings.enabled,
      ready: missing.length === 0,
      missing,
      can_execute: CAN_EXECUTE,
    };
  }

  private async adminRead() {
    await this.access.requireAdmin("admin.settings", "view");
  }

  private async siteRead() {
    const regs = await this.access.regions("sites", "view");
    if (regs !== null && regs.length === 0) {
      throw problems.notFound("The site does not exist or is not visible to you.");
    }
    return regs;
  }

  /** GET /pmo-baseline/status */
  async status() {
    await this.adminRead();
    const counters = parse(
      countersSchema,
      await this.callJ(Prisma.sql`SELECT pmo_baseline_counters() AS j`),
    );
    const settings = (await this.callJ(
      Prisma.sql`SELECT system_values_json('pmo_baseline') AS j`,
    )) as { version: number; items: { key: string; value: unknown }[] };
    const versions = parse(
      baselineVersionsResponseSchema,
      await this.callJ(Prisma.sql`SELECT baseline_versions_json() AS j`),
    );
    return parse(pmoBaselineStatusSchema, {
      counters,
      pmo_baseline_settings: { version: settings.version, items: settings.items },
      can_write: versions.can_write,
    });
  }

  /** GET /pmo-baseline/versions */
  async versions() {
    await this.adminRead();
    return parse(
      baselineVersionsResponseSchema,
      await this.callJ(Prisma.sql`SELECT baseline_versions_json() AS j`),
    );
  }

  /** GET /pmo-baseline/versions/:id */
  async version(rawId: string) {
    await this.adminRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      baselineVersionSchema,
      await this.callJ(Prisma.sql`SELECT baseline_version_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/draft */
  async createDraft(raw: unknown) {
    const b = parse(createDraftSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.callJ(Prisma.sql`SELECT baseline_create_draft(${b.label}::text, ${b.reason}::text,
        ${b.cut_off_date ?? null}::date, ${b.project_id ?? null}::uuid, ${b.seed ?? "latest_approved"}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/entries */
  async saveEntry(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(entrySaveSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.callJ(Prisma.sql`SELECT baseline_entry_save(${id}::uuid, ${b.site_id}::uuid,
        ${b.milestone_code}::text, ${b.baseline_date ?? null}::date, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/approve (step-up) */
  async approve(auth: AuthContext, rawId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(approveSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.callJ(Prisma.sql`SELECT baseline_version_approve(${id}::uuid, ${b.reason}::text,
        ${b.cut_off_date ?? null}::date) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/costs */
  async saveCost(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(costSaveSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.callJ(Prisma.sql`SELECT baseline_cost_save(${id}::uuid, ${b.site_id}::uuid,
        ${b.currency}::text, ${b.planned_cost}::numeric, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/match-costs (step-up) */
  async matchCosts(auth: AuthContext, rawId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(matchSchema, raw);
    return (await this.callJ(
      Prisma.sql`SELECT pmo_baseline_cost_match(${id}::uuid, ${b.reason}::text) AS j`,
    )) as { version_id: string; cut_off_date: string | null; matched: number };
  }

  /** GET /pmo-baseline/evm/:site_id */
  async evm(rawId: string) {
    await this.siteRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      evmStatusSchema,
      await this.callJ(Prisma.sql`SELECT pmo_evm_status(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/evm/:site_id/availability */
  async evmAvailability(rawId: string) {
    await this.siteRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      evmAvailabilitySchema,
      await this.callJ(Prisma.sql`SELECT pmo_evm_availability(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/progress/:site_id */
  async taskProgress(rawId: string) {
    await this.siteRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      taskProgressSchema,
      await this.callJ(Prisma.sql`SELECT pmo_task_progress(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/actuals/:site_id */
  async actuals(rawId: string) {
    await this.siteRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      actualsSummarySchema,
      await this.callJ(Prisma.sql`SELECT pmo_actuals_summary(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/periods */
  async periods() {
    await this.adminRead();
    return parse(
      financialPeriodsResponseSchema,
      await this.callJ(Prisma.sql`SELECT pmo_financial_periods_json() AS j`),
    );
  }

  /** GET /pmo-baseline/periods/match?date=&currency= */
  async matchPeriod(query: Record<string, unknown>) {
    await this.adminRead();
    const q = parse(periodMatchQuerySchema, query);
    const id = (await this.callJ(
      Prisma.sql`SELECT pmo_financial_period_match(${q.date}::date, ${q.currency}::text) AS j`,
    )) as string | null;
    if (!id) return parse(financialPeriodMatchSchema, { period: null });
    return parse(
      financialPeriodMatchSchema,
      await this.callJ(Prisma.sql`SELECT pmo_financial_period_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/periods */
  async savePeriod(raw: unknown) {
    const b = parse(periodSaveSchema, raw);
    return parse(
      financialPeriodSchema,
      await this.callJ(Prisma.sql`SELECT pmo_financial_period_save(${b.code}::text,
      ${b.label}::text, ${b.start_date}::date, ${b.end_date}::date, ${b.currency}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/periods/:id/close (step-up) */
  async closePeriod(auth: AuthContext, rawId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(closeSchema, raw);
    return (await this.callJ(
      Prisma.sql`SELECT pmo_financial_period_close(${id}::uuid, ${b.reason}::text) AS j`,
    )) as { id: string; code: string; status: string };
  }

  /** POST /pmo-baseline/person-rates */
  async savePersonRate(raw: unknown) {
    const b = parse(rateSaveSchema, raw);
    return parse(
      personRateSchema,
      await this.callJ(Prisma.sql`SELECT pmo_person_rate_save(${b.person_id}::uuid,
        ${b.hourly_rate}::numeric, ${b.currency}::text, ${b.reason}::text) AS j`),
    );
  }

  /** GET /pmo-baseline/scenarios */
  async scenarios() {
    await this.adminRead();
    return parse(
      scenariosResponseSchema,
      await this.callJ(Prisma.sql`SELECT pmo_scenarios_json() AS j`),
    );
  }

  /** GET /pmo-baseline/scenarios/:id */
  async scenario(rawId: string) {
    await this.adminRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      scenarioSchema,
      await this.callJ(Prisma.sql`SELECT pmo_scenario_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios */
  async createScenario(raw: unknown) {
    const b = parse(scenarioCreateSchema, raw);
    return parse(
      scenarioSchema,
      await this.callJ(Prisma.sql`SELECT pmo_scenario_create(${b.code}::text, ${b.kind}::text,
        ${b.label}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios/:id/links */
  async linkScenario(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(scenarioLinkSchema, raw);
    return parse(
      scenarioSchema,
      await this.callJ(Prisma.sql`SELECT pmo_scenario_link(${id}::uuid, ${b.source_kind}::text,
        ${b.source_id}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios/:id/status */
  async setScenarioStatus(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(scenarioStatusSchema, raw);
    return parse(
      scenarioSchema,
      await this.callJ(Prisma.sql`SELECT pmo_scenario_set_status(${id}::uuid, ${b.status}::text, ${b.reason}::text) AS j`),
    );
  }

  /** GET /pmo-baseline/counters */
  async counters() {
    await this.adminRead();
    return parse(
      countersSchema,
      await this.callJ(Prisma.sql`SELECT pmo_baseline_counters() AS j`),
    );
  }

  /** POST /pmo-baseline/rollup */
  async rollup(raw: unknown) {
    await this.adminRead();
    const b = parse(rollupSchema, raw);
    return parse(
      rollupResponseSchema,
      await this.callJ(
        Prisma.sql`SELECT pmo_baseline_rollup(${b.project_ids}::uuid[]) AS j`,
      ),
    );
  }

  // --- EVM control accounts (9923) ---
  async evmSettings() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT pmo_evm_settings_state() AS j`);
  }
  async saveEvmSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000), version: z.number().int().optional() }).strict(), raw);
    return this.callJ(Prisma.sql`SELECT admin_set_pmo_evm_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async evmOverview() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT pmo_evm_json() AS j`);
  }
  // --- PLC tolerance (PLC-069/070/071): stored settings + assess ---
  async plcToleranceSettings() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT pmo_plc_tolerance_settings_state() AS j`);
  }
  async savePlcToleranceSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcToleranceSettingsSaveSchema, raw);
    return this.callJ(
      Prisma.sql`SELECT admin_set_pmo_plc_tolerance_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
  }
  /** Compute only, from the stored caps: the body carries no caps, no
   *  escalation target and no window, so none of them can be forged. */
  async plcToleranceAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcToleranceAssessSchema, raw);
    const state = (await this.callJ(
      Prisma.sql`SELECT pmo_plc_tolerance_settings_state() AS j`,
    )) as { settings: PlcToleranceSettings; version: number };
    if (!state.settings.enabled) {
      throw problems.notFound("PLC tolerance settings are disabled.");
    }
    try {
      return {
        ...assessPlcToleranceFromSettings({
          settings: state.settings,
          dimension: b.dimension,
          baselineValue: b.baseline_value ?? null,
          forecastDeviation: b.forecast_deviation,
          actualDeviation: b.actual_deviation,
          requests: (b.requests ?? []).map((r) => ({
            id: r.id,
            projectId: r.project_id,
            stageCode: r.stage_code,
            wbsPackageId: r.wbs_package_id,
            dimension: r.dimension,
            amount: r.amount,
            requesterId: r.requester_id,
            purpose: r.purpose,
            requestedAt: r.requested_at,
          })),
          now: new Date().toISOString(),
          variance: b.variance
            ? {
                baselineVersion: b.variance.baseline_version,
                planned: b.variance.planned,
                forecast: b.variance.forecast,
                actual: b.variance.actual,
                cause: b.variance.cause,
                impact: b.variance.impact,
                correction: b.variance.correction,
              }
            : null,
        }),
        settings_version: state.version,
      };
    } catch (e) {
      throw problems.validation([
        { path: "/dimension", code: "plc_tolerance", message: (e as Error).message },
      ]);
    }
  }

  // --- PLC governance (PLC-063..068): stored matrix/policy + assess ---
  async plcGovernanceSettings() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT pmo_plc_governance_settings_state() AS j`);
  }
  async savePlcGovernanceSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcGovernanceSettingsSaveSchema, raw);
    return this.callJ(
      Prisma.sql`SELECT admin_set_pmo_plc_governance_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
  }
  /** Compute only, from the stored matrix and policy: the body carries no
   *  matrix, quorum, veto or escalation policy, so none can be forged. */
  async plcGovernanceAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcGovernanceAssessSchema, raw);
    const state = (await this.callJ(
      Prisma.sql`SELECT pmo_plc_governance_settings_state() AS j`,
    )) as { settings: PlcGovernanceSettings; version: number };
    if (!state.settings.enabled) {
      throw problems.notFound("PLC governance settings are disabled.");
    }
    try {
      return {
        ...assessPlcGovernanceFromSettings({
          settings: state.settings,
          scopeType: b.scope_type,
          scopeRef: b.scope_ref,
          decisionType: b.decision_type,
          amount: b.amount ?? null,
          creatorId: b.creator_id,
          executorId: b.executor_id,
          verifierId: b.verifier_id ?? null,
          exceptionRequesterId: b.exception_requester_id ?? null,
          exceptionGranterId: b.exception_granter_id ?? null,
          votes: b.votes,
          absentIds: b.absent_ids ?? [],
          revokedIds: b.revoked_ids ?? [],
          snapshotVoterIds: b.snapshot_voter_ids ?? [],
          elapsedHours: b.elapsed_hours,
          now: new Date().toISOString(),
        }),
        settings_version: state.version,
      };
    } catch (e) {
      throw problems.validation([
        { path: "/scope_ref", code: "plc_governance", message: (e as Error).message },
      ]);
    }
  }


  // --- PMI uncertainty simulation (topic 12, migration 12113): dry only ---
  async pmiUncertaintySettings() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT pmo_pmi_uncertainty_state() AS j`);
  }
  async savePmiUncertaintySettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({
      settings: z.object({
        enabled: z.boolean(),
        default_iterations: z.number().int().min(100).max(20000),
        max_iterations: z.number().int().min(100).max(100000),
        max_drivers: z.number().int().min(1).max(1000),
        confidence_levels: z.array(z.number().min(1).max(99)).min(1).max(10),
        default_confidence: z.number().int().min(1).max(99),
        distribution: z.enum(["triangular", "beta_pert"]),
        sensitivity_enabled: z.boolean(),
        ask_context_enabled: z.boolean(),
        mobile_enabled: z.boolean(),
        notify_on_breach: z.boolean(),
      }).strict(),
      reason: z.string().trim().min(3).max(1000),
      version: z.number().int().optional(),
    }).strict(), raw);
    return this.callJ(
      Prisma.sql`SELECT admin_set_pmo_pmi_uncertainty(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
  }
  /**
   * Dry Monte Carlo / PERT over schedule or cost drivers referenced from
   * their owners. Compute only: no baseline, forecast or change is written
   * (`baseline_changed: false`); adopting a result stays with the existing
   * change and tolerance decision doors in this carrier.
   */
  async pmiUncertaintySimulate(raw: unknown) {
    await this.adminRead();
    const b = parse(z.object({
      baseline_ref: z.string().trim().min(1).max(200),
      scenario_ref: z.string().trim().max(200).optional(),
      unit: z.string().trim().min(1).max(40),
      drivers: z.array(z.object({
        id: z.string().trim().min(1).max(120),
        label: z.string().trim().min(1).max(200),
        kind: z.enum(["duration_days", "cost"]),
        optimistic: z.number(), most_likely: z.number(), pessimistic: z.number(),
        task_ref: z.string().max(200).optional(),
        stage_ref: z.string().max(200).optional(),
        change_ref: z.string().max(200).optional(),
        risk_ref: z.string().max(200).optional(),
        correlation_group: z.string().max(120).optional(),
      }).strict()).min(1).max(1000),
      iterations: z.number().int().min(100).max(100000).optional(),
      seed: z.number().int().optional(),
      confidence: z.number().min(1).max(99).optional(),
      target: z.number().optional(),
    }).strict(), raw);
    const state = (await this.callJ(
      Prisma.sql`SELECT pmo_pmi_uncertainty_state() AS j`,
    )) as PmiUncertaintySettings & { version: number };
    const cfg = pmiUncertaintySettings(state);
    if (!cfg.enabled) throw problems.notFound("PMI uncertainty simulation is disabled.");
    return { ...simulateUncertainty(cfg, b), settings_version: state.version };
  }

  // --- PLC-063..071 persisted lifecycle (migration 12078) ---
  // Stored matrix/policy/caps only; the body never supplies them. Decisions
  // freeze the matrix+policy snapshot at opening, votes re-assess from the
  // persisted votes plus current revocations, a timeout escalates and never
  // approves, and a deviation opens a decision without rewriting baseline.
  private async plcGovernanceState() {
    return (await this.callJ(
      Prisma.sql`SELECT pmo_plc_governance_settings_state() AS j`,
    )) as { settings: PlcGovernanceSettings; version: number };
  }
  private async plcToleranceState() {
    return (await this.callJ(
      Prisma.sql`SELECT pmo_plc_tolerance_settings_state() AS j`,
    )) as { settings: PlcToleranceSettings; version: number };
  }
  private plcRefuse(path: string, message: string): never {
    throw problems.validation([{ path, code: "plc_governance", message }]);
  }

  async plcDecisionOpen(raw: unknown) {
    await this.adminRead();
    const b = parse(plcDecisionOpenSchema, raw);
    const state = await this.plcGovernanceState();
    if (!state.settings.enabled) throw problems.notFound("PLC governance settings are disabled.");
    let row;
    try {
      row = resolvePlcResponsibility(state.settings, b.scope_type, b.scope_ref);
    } catch (e) {
      this.plcRefuse("/scope_ref", (e as Error).message);
    }
    const policy: Record<string, unknown> = { ...state.settings };
    delete policy.matrix;
    return this.callJ(
      Prisma.sql`SELECT plc_decision_create(${JSON.stringify({
        ...b,
        accountable_id: row!.accountable,
        informed: row!.informed ?? [],
        matrix_snapshot: row,
        policy_snapshot: policy,
        settings_version: state.version,
      })}::jsonb) AS j`,
    );
  }
  async plcDecisionList(status: string | undefined) {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_decision_list(${status ?? null}::text) AS j`);
  }
  async plcDecisionGet(id: string) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The PLC decision does not exist.");
    return this.callJ(Prisma.sql`SELECT plc_decision_get(${id}::uuid) AS j`);
  }
  async plcDecisionVote(auth: AuthContext, id: string, raw: unknown) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The PLC decision does not exist.");
    const b = parse(plcDecisionVoteSchema, raw);
    const state = await this.plcGovernanceState();
    if (!state.settings.enabled) throw problems.notFound("PLC governance settings are disabled.");
    const current = (await this.callJ(
      Prisma.sql`SELECT plc_decision_get(${id}::uuid) AS j`,
    )) as {
      decision: Record<string, unknown> & { status: string; opened_at: string };
      votes: PlcGovernanceVote[];
      revoked_ids: string[];
    };
    if (!plcDecisionAcceptsVote(current.decision.status)) {
      this.plcRefuse("/id", `PLC decision is ${current.decision.status}; a settled decision accepts no vote (PLC-064).`);
    }
    const refusal = plcVoteRecorderRefusal({
      actorId: auth.user.id,
      voterId: b.voter_id,
      delegatedFrom: b.delegated_from ?? null,
      alternateFor: b.alternate_for ?? null,
      revokedIds: current.revoked_ids ?? [],
      actorIsAdmin: true,
    });
    if (refusal) this.plcRefuse("/voter_id", refusal);
    const after = (await this.callJ(
      Prisma.sql`SELECT plc_decision_vote(${id}::uuid, ${JSON.stringify(b)}::jsonb) AS j`,
    )) as typeof current;
    const d = after.decision as unknown as Record<string, unknown> & {
      scope_type: never; scope_ref: string; decision_type: string; amount: number | null;
      creator_id: string; executor_id: string; verifier_id: string | null;
      exception_requester_id: string | null; opened_at: string;
    };
    const elapsed = Math.max(0, (Date.now() - Date.parse(d.opened_at)) / 3_600_000);
    let assessment;
    try {
      assessment = assessPlcGovernanceFromSettings({
        settings: state.settings,
        scopeType: d.scope_type,
        scopeRef: d.scope_ref,
        decisionType: d.decision_type,
        amount: d.amount ?? null,
        creatorId: d.creator_id,
        executorId: d.executor_id,
        verifierId: d.verifier_id ?? null,
        exceptionRequesterId: d.exception_requester_id ?? null,
        votes: after.votes,
        absentIds: b.absent_ids ?? [],
        revokedIds: after.revoked_ids ?? [],
        snapshotVoterIds: after.votes.map((v) => v.voter_id),
        elapsedHours: elapsed,
        now: new Date().toISOString(),
      });
    } catch (e) {
      this.plcRefuse("/scope_ref", (e as Error).message);
    }
    const status = plcDecisionStatusFromVerdict(
      assessment!.decision.verdict,
      assessment!.escalation.currentStep,
    );
    const settled = await this.callJ(
      Prisma.sql`SELECT plc_decision_settle(${id}::uuid, ${status}::text,
        ${JSON.stringify(assessment)}::jsonb, ${assessment!.escalation.currentStep}::text) AS j`,
    );
    return { decision: settled, assessment, settings_version: state.version };
  }
  async plcDelegationCreate(raw: unknown) {
    await this.adminRead();
    const b = parse(plcDelegationCreateSchema, raw);
    const state = await this.plcGovernanceState();
    const days = (Date.parse(b.valid_to) - Date.parse(b.valid_from)) / 86_400_000;
    if (!(days > 0) || days > state.settings.delegation.max_days) {
      this.plcRefuse("/valid_to", `delegation window exceeds the stored ${state.settings.delegation.max_days}-day ceiling (PLC-065).`);
    }
    if (b.subdelegated && !state.settings.delegation.allow_subdelegation) {
      this.plcRefuse("/subdelegated", "sub-delegation is not permitted by the stored settings (PLC-065).");
    }
    if (
      b.amount_ceiling != null &&
      state.settings.delegation.max_amount != null &&
      b.amount_ceiling > state.settings.delegation.max_amount
    ) {
      this.plcRefuse("/amount_ceiling", "delegation ceiling exceeds the stored ceiling (PLC-065).");
    }
    return this.callJ(Prisma.sql`SELECT plc_delegation_create(${JSON.stringify(b)}::jsonb) AS j`);
  }
  async plcDelegationList() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_delegation_list() AS j`);
  }
  async plcDelegationRevoke(id: string, raw: unknown) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The delegation does not exist.");
    const b = parse(plcReasonSchema, raw);
    return this.callJ(Prisma.sql`SELECT plc_delegation_revoke(${id}::uuid, ${b.reason}::text) AS j`);
  }
  async plcAlternateCreate(raw: unknown) {
    await this.adminRead();
    const b = parse(plcAlternateCreateSchema, raw);
    const state = await this.plcGovernanceState();
    if (state.settings.alternate.activation !== "either" && b.activation !== state.settings.alternate.activation) {
      this.plcRefuse("/activation", `alternate activation must be ${state.settings.alternate.activation} by the stored settings (PLC-066).`);
    }
    return this.callJ(Prisma.sql`SELECT plc_alternate_create(${JSON.stringify(b)}::jsonb) AS j`);
  }
  async plcAlternateActivate(id: string, raw: unknown) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The alternate does not exist.");
    const b = parse(plcReasonSchema, raw);
    return this.callJ(Prisma.sql`SELECT plc_alternate_activate(${id}::uuid, ${b.reason}::text) AS j`);
  }
  async plcAlternateList() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_alternate_list() AS j`);
  }
  async plcRevocationCreate(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcRevocationCreateSchema, raw);
    const state = await this.plcGovernanceState();
    return this.callJ(
      Prisma.sql`SELECT plc_revocation_create(${JSON.stringify({
        ...b,
        reassigned_to: b.reassigned_to ?? state.settings.revocation.reassign_to,
      })}::jsonb) AS j`,
    );
  }
  async plcRevocationList() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_revocation_list() AS j`);
  }
  /** Graded escalation tick: escalates due open decisions, never approves. */
  async plcGovernanceTick() {
    await this.adminRead();
    const state = await this.plcGovernanceState();
    const tick = (await this.callJ(Prisma.sql`SELECT plc_gov_tick() AS j`)) as {
      due: { id: string; opened_at: string; status: string; escalation_step: string | null }[];
    };
    const escalated: unknown[] = [];
    for (const item of tick.due ?? []) {
      const due = plcEscalationDue(item.opened_at, state.settings.escalation.steps, new Date().toISOString());
      if (!due || due.step === item.escalation_step) continue;
      escalated.push(
        await this.callJ(
          Prisma.sql`SELECT plc_decision_settle(${item.id}::uuid, ${"escalated"}::text,
            ${JSON.stringify({ escalation: due, timeout_approves: false })}::jsonb, ${due.step}::text) AS j`,
        ),
      );
    }
    return { escalated, timeout_approves: false, settings_version: state.version };
  }

  async plcDeviationOpen(raw: unknown) {
    await this.adminRead();
    const b = parse(plcDeviationOpenSchema, raw);
    const tol = await this.plcToleranceState();
    if (!tol.settings.enabled) throw problems.notFound("PLC tolerance settings are disabled.");
    const window = (await this.callJ(
      Prisma.sql`SELECT plc_tolerance_requests_window(${b.project_ref}::text, ${b.stage_code}::text,
        ${b.wbs_package_id}::text, ${b.dimension}::text, ${tol.settings.splitting_window_days}::int) AS j`,
    )) as { items: Record<string, unknown>[] };
    const requests = [
      ...(window.items ?? []).map((r) => ({
        id: String(r.id), projectId: String(r.project_ref), stageCode: String(r.stage_code),
        wbsPackageId: String(r.wbs_package_id), dimension: b.dimension,
        amount: Number(r.amount), requesterId: String(r.requester_id),
        purpose: String(r.purpose), requestedAt: String(r.created_at),
      })),
      {
        id: "new", projectId: b.project_ref, stageCode: b.stage_code,
        wbsPackageId: b.wbs_package_id, dimension: b.dimension, amount: b.amount,
        requesterId: b.requester_id, purpose: b.purpose, requestedAt: new Date().toISOString(),
      },
    ];
    let result;
    try {
      result = assessPlcToleranceFromSettings({
        settings: tol.settings,
        dimension: b.dimension,
        baselineValue: b.baseline_value ?? null,
        forecastDeviation: b.forecast_deviation,
        actualDeviation: b.actual_deviation,
        requests,
        now: new Date().toISOString(),
        variance: {
          baselineVersion: b.baseline_version, planned: b.planned, forecast: b.forecast,
          actual: b.actual, cause: b.cause, impact: b.impact, correction: b.correction,
        },
      });
    } catch (e) {
      this.plcRefuse("/dimension", (e as Error).message);
    }
    await this.callJ(
      Prisma.sql`SELECT plc_tolerance_request_create(${JSON.stringify({
        project_ref: b.project_ref, stage_code: b.stage_code, wbs_package_id: b.wbs_package_id,
        dimension: b.dimension, amount: b.amount, requester_id: b.requester_id, purpose: b.purpose,
      })}::jsonb) AS j`,
    );
    const life = plcDeviationStatus({
      verdict: result!.assessment.verdict,
      splittingDetected: result!.splitting.splittingDetected,
    });
    let decision: unknown = null;
    if (life.opens_decision) {
      const gov = await this.plcGovernanceState();
      if (gov.settings.enabled) {
        try {
          decision = await this.plcDecisionOpen({
            scope_type: "project", scope_ref: b.project_ref,
            decision_type: `tolerance_${b.dimension}`,
            title: `PLC deviation ${b.dimension} (${life.status})`,
            amount: b.amount, creator_id: b.requester_id, executor_id: b.requester_id,
          });
        } catch {
          decision = null;
        }
      }
    }
    const deviation = await this.callJ(
      Prisma.sql`SELECT plc_deviation_create(${JSON.stringify({
        project_ref: b.project_ref, stage_code: b.stage_code, wbs_package_id: b.wbs_package_id,
        dimension: b.dimension, baseline_version: b.baseline_version,
        baseline_value: b.baseline_value ?? null, planned: b.planned, forecast: b.forecast,
        actual: b.actual, forecast_deviation: b.forecast_deviation,
        actual_deviation: b.actual_deviation, cap: result!.tolerance.cap,
        unit: result!.tolerance.unit, binding_source: result!.tolerance.bindingSource,
        verdict: result!.assessment.verdict, splitting: result!.splitting,
        cause: b.cause, impact: b.impact, correction: b.correction, status: life.status,
        decision_id: (decision as { id?: string } | null)?.id ?? null,
        requester_id: b.requester_id, idempotency_key: b.idempotency_key ?? null,
      })}::jsonb) AS j`,
    );
    return {
      deviation, decision, assessment: result, may_commit: life.may_commit,
      opens_decision: life.opens_decision, rewrites_baseline: false,
      settings_version: tol.version,
    };
  }
  async plcDeviationList(status: string | undefined) {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_deviation_list(${status ?? null}::text) AS j`);
  }
  async plcDeviationGet(id: string) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The PLC deviation does not exist.");
    return this.callJ(Prisma.sql`SELECT plc_deviation_get(${id}::uuid) AS j`);
  }
  async plcDeviationSettle(id: string, raw: unknown) {
    await this.adminRead();
    if (!uuidSchema.safeParse(id).success) throw problems.notFound("The PLC deviation does not exist.");
    const b = parse(plcDeviationSettleSchema, raw);
    const current = (await this.callJ(
      Prisma.sql`SELECT plc_deviation_get(${id}::uuid) AS j`,
    )) as { status: string; requester_id: string };
    const refusal = plcDeviationSettleRefusal({
      status: current.status, decision: b.decision,
      requesterId: current.requester_id, deciderId: b.decider_id ?? null,
    });
    if (refusal) this.plcRefuse("/decision", refusal);
    return this.callJ(
      Prisma.sql`SELECT plc_deviation_settle(${id}::uuid, ${b.close ? "closed" : "decided"}::text,
        ${JSON.stringify({ ...b, rewrites_baseline: false })}::jsonb) AS j`,
    );
  }

  async saveEvm(kind: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.callJ(Prisma.sql`SELECT pmo_evm_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
  }


  // --- Budget, reserve and unified governance layers (initiation) ---
  private plcBudgetFrom(b: {
    project_ref: string; currency: string; base_estimate: number;
    contingency_reserve: number; management_reserve: number;
    funding_source: string; funding_amount: number; committed?: number;
    actual?: number; forecast_at_completion?: number | null;
    contingency_drawn?: number; management_drawn?: number;
  }): PlcBudget {
    return {
      projectRef: b.project_ref, currency: b.currency,
      baseEstimate: b.base_estimate, contingencyReserve: b.contingency_reserve,
      managementReserve: b.management_reserve, fundingSource: b.funding_source,
      fundingAmount: b.funding_amount, committed: b.committed, actual: b.actual,
      forecastAtCompletion: b.forecast_at_completion ?? null,
      contingencyDrawn: b.contingency_drawn, managementDrawn: b.management_drawn,
    };
  }
  /** Compute-only budget verdict; tolerance and quorum stay stored. */
  async plcBudgetAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcBudgetCreateSchema, raw);
    return { assessment: assessPlcBudget(this.plcBudgetFrom(b.budget)) };
  }
  /** AI-10.02 three-way procurement match (compute only, off by default):
   * purchase order / goods receipt / invoice discrepancies and duplicate
   * invoices are review flags with citations; AI never approves or pays. */
  async procurementMatchAssess(raw: unknown) {
    await this.adminRead();
    const doc = z.object({
      kind: z.enum(["purchase_order", "goods_receipt", "invoice"]),
      id: z.string().min(1).max(120),
      supplier: z.string().min(1).max(200),
      amount: z.number().finite().min(0),
      quantity: z.number().finite().min(0),
      po_ref: z.string().min(1).max(120).optional(),
      invoice_no: z.string().min(1).max(120).optional(),
      date: z.string().min(1).max(40),
    }).strict();
    const b = parse(z.object({
      purchase_order: doc,
      goods_receipt: doc.nullable().optional(),
      invoice: doc,
      invoices: z.array(doc).max(1000).optional(),
      tolerance_percent: z.number().finite().min(0).max(100).optional(),
    }).strict(), raw);
    return {
      defaults: AI_PROCUREMENT_DEFAULTS,
      match: threeWayMatch(b.purchase_order, b.goods_receipt ?? null, b.invoice, b.tolerance_percent ?? 0),
      duplicate_invoices: duplicateInvoices(b.invoices ?? [b.invoice]),
    };
  }
  async plcBudgetCreate(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcBudgetCreateSchema, raw);
    const assessment = assessPlcBudget(this.plcBudgetFrom(b.budget));
    if (assessment.errors.length) {
      throw problems.validation(assessment.errors.map((code) => ({
        path: "/budget", code, message: `Budget refused: ${code}.` })));
    }
    return this.callJ(Prisma.sql`SELECT plc_budget_create(${JSON.stringify({
      ...b.budget, assessment, idempotency_key: b.idempotency_key ?? null,
    })}::jsonb, ${b.reason}::text) AS j`);
  }
  async plcBudgetList() {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_budget_list() AS j`);
  }
  async plcBudgetGet(id: string) {
    await this.adminRead();
    return this.callJ(Prisma.sql`SELECT plc_budget_get(${id}::uuid) AS j`);
  }
  /** Reserve drawdown against the persisted budget: contingency inside
   *  tolerance is managed/reported; management reserve needs a governance
   *  decision by someone other than the requester (existing quorum). */
  async plcReserveDrawdown(id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcReserveDrawdownSchema, raw);
    const current = (await this.callJ(
      Prisma.sql`SELECT plc_budget_get(${id}::uuid) AS j`,
    )) as { budget: Record<string, unknown> };
    const stored = current.budget;
    const budget = this.plcBudgetFrom({
      project_ref: String(stored.project_ref), currency: String(stored.currency),
      base_estimate: Number(stored.base_estimate),
      contingency_reserve: Number(stored.contingency_reserve),
      management_reserve: Number(stored.management_reserve),
      funding_source: String(stored.funding_source),
      funding_amount: Number(stored.funding_amount),
      committed: Number(stored.committed ?? 0), actual: Number(stored.actual ?? 0),
      forecast_at_completion: stored.forecast_at_completion == null
        ? null : Number(stored.forecast_at_completion),
      contingency_drawn: Number(stored.contingency_drawn ?? 0),
      management_drawn: Number(stored.management_drawn ?? 0),
    });
    const verdict = assessPlcReserveDrawdown({
      budget, reserve: b.reserve, amount: b.amount, requesterId: b.requester_id,
      withinTolerance: b.within_tolerance,
      decision: b.decision ? { decision: b.decision.decision,
        deciderId: b.decision.decider_id ?? null,
        reference: b.decision.reference ?? null } : null,
    });
    if (!verdict.mayDraw) {
      throw problems.validation(verdict.errors.map((code) => ({
        path: "/amount", code, message: `Reserve drawdown refused: ${code}.` })));
    }
    return this.callJ(Prisma.sql`SELECT plc_reserve_drawdown(${id}::uuid, ${JSON.stringify({
      reserve: b.reserve, amount: b.amount, requester_id: b.requester_id,
      decision: b.decision ?? null, verdict,
      idempotency_key: b.idempotency_key ?? null,
    })}::jsonb, ${b.reason}::text) AS j`);
  }
  /** INIT-02: compute-only Business Case finance verdict (budget cap,
   *  contingency, approval limit, cost/benefit tolerance, sensitivity).
   *  Forecast/approval breach escalates to the lead Sponsor before
   *  commitment; budget-cap breach stops until an Executive/board
   *  decision; Controlling PMO never overrides Sponsor/board/acceptance;
   *  silence is never approval. Writes nothing, approves nothing. */
  async plcBusinessCaseFinanceAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcBusinessCaseFinanceAssessSchema, raw);
    try {
      return { assessment: assessPlcBusinessCaseFinance({
        recommendedCost: b.recommended_cost,
        recommendedBenefit: b.recommended_benefit,
        forecastCost: b.forecast_cost,
        forecastBenefit: b.forecast_benefit,
        budgetCap: b.budget_cap,
        contingencyPct: b.contingency_pct,
        approvalLimit: b.approval_limit,
        costTolerancePct: b.cost_tolerance_pct,
        benefitTolerancePct: b.benefit_tolerance_pct,
        sensitivityPct: b.sensitivity_pct,
        commitmentAmount: b.commitment_amount,
      }) };
    } catch (e) {
      throw problems.validation([
        { path: "/budget_cap", code: "plc_business_case_finance", message: (e as Error).message },
      ]);
    }
  }
  /** Unified layer resolution over the stored decision quorum. */
  async plcGovernanceLayerResolve(raw: unknown) {
    await this.adminRead();
    const b = parse(plcGovernanceLayerResolveSchema, raw);
    const state = await this.plcGovernanceState();
    return { ...resolvePlcGovernanceLayer({
      settings: state.settings, startLayer: b.start_layer, amount: b.amount ?? null,
    }), settings_version: state.version };
  }
}
