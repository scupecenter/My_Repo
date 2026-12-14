import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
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
} from "./pmo-baseline.schema";
import {
  assessPlcToleranceFromSettings,
  type PlcToleranceSettings,
} from "./plc-finance";
import {
  assessPlcGovernanceFromSettings,
  type PlcGovernanceSettings,
} from "./plc-governance";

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
export class PmoBaselineService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private async adminRead() {
    await this.access.requireAdmin("admin.settings", "view");
  }

  private async siteRead(siteId: string) {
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
      await this.call(Prisma.sql`SELECT pmo_baseline_counters() AS j`),
    );
    const settings = (await this.call(
      Prisma.sql`SELECT system_values_json('pmo_baseline') AS j`,
    )) as { version: number; items: { key: string; value: unknown }[] };
    const versions = parse(
      baselineVersionsResponseSchema,
      await this.call(Prisma.sql`SELECT baseline_versions_json() AS j`),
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
      await this.call(Prisma.sql`SELECT baseline_versions_json() AS j`),
    );
  }

  /** GET /pmo-baseline/versions/:id */
  async version(rawId: string) {
    await this.adminRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      baselineVersionSchema,
      await this.call(Prisma.sql`SELECT baseline_version_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/draft */
  async createDraft(raw: unknown) {
    const b = parse(createDraftSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.call(Prisma.sql`SELECT baseline_create_draft(${b.label}::text, ${b.reason}::text,
        ${b.cut_off_date ?? null}::date, ${b.project_id ?? null}::uuid, ${b.seed ?? "latest_approved"}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/entries */
  async saveEntry(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(entrySaveSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.call(Prisma.sql`SELECT baseline_entry_save(${id}::uuid, ${b.site_id}::uuid,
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
      await this.call(Prisma.sql`SELECT baseline_version_approve(${id}::uuid, ${b.reason}::text,
        ${b.cut_off_date ?? null}::date) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/costs */
  async saveCost(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(costSaveSchema, raw);
    return parse(
      baselineVersionSchema,
      await this.call(Prisma.sql`SELECT baseline_cost_save(${id}::uuid, ${b.site_id}::uuid,
        ${b.currency}::text, ${b.planned_cost}::numeric, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/versions/:id/match-costs (step-up) */
  async matchCosts(auth: AuthContext, rawId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(matchSchema, raw);
    return (await this.call(
      Prisma.sql`SELECT pmo_baseline_cost_match(${id}::uuid, ${b.reason}::text) AS j`,
    )) as { version_id: string; cut_off_date: string | null; matched: number };
  }

  /** GET /pmo-baseline/evm/:site_id */
  async evm(rawId: string) {
    await this.siteRead(rawId);
    const id = parse(uuidSchema, rawId);
    return parse(
      evmStatusSchema,
      await this.call(Prisma.sql`SELECT pmo_evm_status(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/evm/:site_id/availability */
  async evmAvailability(rawId: string) {
    await this.siteRead(rawId);
    const id = parse(uuidSchema, rawId);
    return parse(
      evmAvailabilitySchema,
      await this.call(Prisma.sql`SELECT pmo_evm_availability(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/progress/:site_id */
  async taskProgress(rawId: string) {
    await this.siteRead(rawId);
    const id = parse(uuidSchema, rawId);
    return parse(
      taskProgressSchema,
      await this.call(Prisma.sql`SELECT pmo_task_progress(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/actuals/:site_id */
  async actuals(rawId: string) {
    await this.siteRead(rawId);
    const id = parse(uuidSchema, rawId);
    return parse(
      actualsSummarySchema,
      await this.call(Prisma.sql`SELECT pmo_actuals_summary(${id}::uuid) AS j`),
    );
  }

  /** GET /pmo-baseline/periods */
  async periods() {
    await this.adminRead();
    return parse(
      financialPeriodsResponseSchema,
      await this.call(Prisma.sql`SELECT pmo_financial_periods_json() AS j`),
    );
  }

  /** GET /pmo-baseline/periods/match?date=&currency= */
  async matchPeriod(query: Record<string, unknown>) {
    await this.adminRead();
    const q = parse(periodMatchQuerySchema, query);
    const id = (await this.call(
      Prisma.sql`SELECT pmo_financial_period_match(${q.date}::date, ${q.currency}::text) AS j`,
    )) as string | null;
    if (!id) return parse(financialPeriodMatchSchema, { period: null });
    return parse(
      financialPeriodMatchSchema,
      await this.call(Prisma.sql`SELECT pmo_financial_period_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/periods */
  async savePeriod(raw: unknown) {
    const b = parse(periodSaveSchema, raw);
    return parse(
      financialPeriodSchema,
      await this.call(Prisma.sql`SELECT pmo_financial_period_save(${b.code}::text,
      ${b.label}::text, ${b.start_date}::date, ${b.end_date}::date, ${b.currency}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/periods/:id/close (step-up) */
  async closePeriod(auth: AuthContext, rawId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const id = parse(uuidSchema, rawId);
    const b = parse(closeSchema, raw);
    return (await this.call(
      Prisma.sql`SELECT pmo_financial_period_close(${id}::uuid, ${b.reason}::text) AS j`,
    )) as { id: string; code: string; status: string };
  }

  /** POST /pmo-baseline/person-rates */
  async savePersonRate(raw: unknown) {
    const b = parse(rateSaveSchema, raw);
    return parse(
      personRateSchema,
      await this.call(Prisma.sql`SELECT pmo_person_rate_save(${b.person_id}::uuid,
        ${b.hourly_rate}::numeric, ${b.currency}::text, ${b.reason}::text) AS j`),
    );
  }

  /** GET /pmo-baseline/scenarios */
  async scenarios() {
    await this.adminRead();
    return parse(
      scenariosResponseSchema,
      await this.call(Prisma.sql`SELECT pmo_scenarios_json() AS j`),
    );
  }

  /** GET /pmo-baseline/scenarios/:id */
  async scenario(rawId: string) {
    await this.adminRead();
    const id = parse(uuidSchema, rawId);
    return parse(
      scenarioSchema,
      await this.call(Prisma.sql`SELECT pmo_scenario_json(${id}::uuid) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios */
  async createScenario(raw: unknown) {
    const b = parse(scenarioCreateSchema, raw);
    return parse(
      scenarioSchema,
      await this.call(Prisma.sql`SELECT pmo_scenario_create(${b.code}::text, ${b.kind}::text,
        ${b.label}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios/:id/links */
  async linkScenario(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(scenarioLinkSchema, raw);
    return parse(
      scenarioSchema,
      await this.call(Prisma.sql`SELECT pmo_scenario_link(${id}::uuid, ${b.source_kind}::text,
        ${b.source_id}::text, ${b.reason}::text) AS j`),
    );
  }

  /** POST /pmo-baseline/scenarios/:id/status */
  async setScenarioStatus(rawId: string, raw: unknown) {
    const id = parse(uuidSchema, rawId);
    const b = parse(scenarioStatusSchema, raw);
    return parse(
      scenarioSchema,
      await this.call(Prisma.sql`SELECT pmo_scenario_set_status(${id}::uuid, ${b.status}::text, ${b.reason}::text) AS j`),
    );
  }

  /** GET /pmo-baseline/counters */
  async counters() {
    await this.adminRead();
    return parse(
      countersSchema,
      await this.call(Prisma.sql`SELECT pmo_baseline_counters() AS j`),
    );
  }

  /** POST /pmo-baseline/rollup */
  async rollup(raw: unknown) {
    await this.adminRead();
    const b = parse(rollupSchema, raw);
    return parse(
      rollupResponseSchema,
      await this.call(
        Prisma.sql`SELECT pmo_baseline_rollup(${b.project_ids}::uuid[]) AS j`,
      ),
    );
  }

  // --- EVM control accounts (9923) ---
  async evmSettings() {
    await this.adminRead();
    return this.call(Prisma.sql`SELECT pmo_evm_settings_state() AS j`);
  }
  async saveEvmSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000), version: z.number().int().optional() }).strict(), raw);
    return this.call(Prisma.sql`SELECT admin_set_pmo_evm_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`);
  }
  async evm() {
    await this.adminRead();
    return this.call(Prisma.sql`SELECT pmo_evm_json() AS j`);
  }
  // --- PLC tolerance (PLC-069/070/071): stored settings + assess ---
  async plcToleranceSettings() {
    await this.adminRead();
    return this.call(Prisma.sql`SELECT pmo_plc_tolerance_settings_state() AS j`);
  }
  async savePlcToleranceSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcToleranceSettingsSaveSchema, raw);
    return this.call(
      Prisma.sql`SELECT admin_set_pmo_plc_tolerance_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
  }
  /** Compute only, from the stored caps: the body carries no caps, no
   *  escalation target and no window, so none of them can be forged. */
  async plcToleranceAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcToleranceAssessSchema, raw);
    const state = (await this.call(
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
    return this.call(Prisma.sql`SELECT pmo_plc_governance_settings_state() AS j`);
  }
  async savePlcGovernanceSettings(raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(plcGovernanceSettingsSaveSchema, raw);
    return this.call(
      Prisma.sql`SELECT admin_set_pmo_plc_governance_settings(${JSON.stringify(b.settings)}::jsonb, ${b.reason}::text, ${b.version ?? null}::int) AS j`,
    );
  }
  /** Compute only, from the stored matrix and policy: the body carries no
   *  matrix, quorum, veto or escalation policy, so none can be forged. */
  async plcGovernanceAssess(raw: unknown) {
    await this.adminRead();
    const b = parse(plcGovernanceAssessSchema, raw);
    const state = (await this.call(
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

  async saveEvm(kind: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.call(Prisma.sql`SELECT pmo_evm_save(${kind}::text, ${JSON.stringify(b.record)}::jsonb, ${b.reason}::text) AS j`);
  }

}
