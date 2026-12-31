import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AccessService } from "../access/access.service";
import { StepUpService } from "../auth/step-up.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { parse, uuidSchema } from "../common/zod";
import { DashboardAlertsStripService } from "../dashboard/dashboard-alerts-strip.service";
import { DbDoorService } from "../platform/db-door";
import { PmoJsonDoorService } from "../platform/pmo-json-door.service";
import {
  benefitGoalLinkSchema,
  benefitReviewSchema,
  metricsComputeSchema,
  portfolioCreateSchema,
  portfolioMemberRemoveSchema,
  portfolioMemberSchema,
  portfolioPutSchema,
  projectCreateSchema,
  projectPutSchema,
  projectSiteSchema,
  pmoSettingsPutSchema,
  rebalanceRunSchema,
  strategyCreateSchema,
  strategyGoalSchema,
  strategyPutSchema,
  terminateSchema,
} from "./pmo-foundation.schema";
import { TELECOM_METRICS, TELECOM_METRICS_SETTINGS, costPerOnAir, goalFullyLinked, goalLinkGaps, goalsLinkedPct, onAirForecast, onAirRatePct, scopeReadyPct } from "./telecom-metrics.rules";

const scopeKeySchema = z.string().trim().min(1).max(100);
const regionIdSchema = z.number().int().min(1).max(99);

/**
 * PMO foundation (contract 0.15.9643, migrations 9643-9646): the project object, one portfolio model with enforced
 * membership levels, the strategic layer, the shared metrics dictionary, the benefit-to-goal link, the contractor
 * validation control and the PMO alerts.
 *
 * Reads are gated in SQL by portfolio membership (decision Q-1): a caller sees only the portfolios they belong to,
 * a System Admin sees every portfolio. Writes need admin.settings edit, or the operator of the own portfolio
 * within the portfolio settings (off by default), a reason and If-Match where the row is versioned, and are
 * audited by the definer functions. The database checks the rules again; a plain portfolio member is
 * read-only and membership alone never grants editing a site record.
 */
@Injectable()
export class PmoFoundationService extends PmoJsonDoorService {
  constructor(
    door: DbDoorService,
    access: AccessService,
    private readonly alertsStrip: DashboardAlertsStripService,
    private readonly stepUp: StepUpService,
  ) {
    super(door, access);
  }

  /** GET /pmo/pickers?kinds=&q=&limit= (DOM-01): picker records inside the caller's rights. */
  async pickers(auth: AuthContext, kindsRaw: unknown, qRaw: unknown, limitRaw: unknown) {
    this.userId(auth);
    const kinds = parse(
      z.array(z.enum(["portfolios", "projects", "sites", "programmes", "users", "goals", "benefits", "boards", "documents", "risks"])).max(10),
      typeof kindsRaw === "string" && kindsRaw.trim() ? kindsRaw.split(",").map((k) => k.trim()).filter(Boolean) : [],
    );
    const q = parse(z.string().trim().max(200).optional(), typeof qRaw === "string" ? qRaw : undefined) ?? null;
    const limit = parse(z.coerce.number().int().min(1).max(50).optional(), limitRaw) ?? 50;
    return this.one<Record<string, unknown[]>>(
      this.door.queryRows<{ j: Record<string, unknown[]> }[]>`
        SELECT pmo_pickers_json(${kinds}::text[], ${q}::text, ${limit}::int) AS j`,
    );
  }

  /** GET /pmo/portfolios */
  async portfolios(auth: AuthContext) {
    return this.one<{ portfolios: unknown[] }>(
      this.door.queryRows<{ j: { portfolios: unknown[] } }[]>`
        SELECT pmo_portfolios_json(${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id */
  async portfolio(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/projects */
  async portfolioProjects(auth: AuthContext, id: string) {
    return this.one<{ projects: unknown[]; total: number }>(
      this.door.queryRows<{ j: { projects: unknown[]; total: number } }[]>`
        SELECT pmo_projects_json(${this.userId(auth)}::uuid, ${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/rollup?ref_date= */
  async portfolioRollup(auth: AuthContext, id: string, refDate: unknown) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_rollup(${parse(uuidSchema, id)}::uuid, ${this.refDate(refDate)}::date, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/members */
  async portfolioMembers(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_members_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/portfolios/:id/sites */
  async portfolioSites(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_sites_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/projects */
  async projects(auth: AuthContext) {
    return this.one<{ projects: unknown[]; total: number }>(
      this.door.queryRows<{ j: { projects: unknown[]; total: number } }[]>`
        SELECT pmo_projects_json(${this.userId(auth)}::uuid, NULL::uuid) AS j`,
    );
  }

  /** GET /pmo/projects/:id */
  async project(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/member-projects: the F-03 proof — exactly the projects the caller's memberships admit. */
  async memberProjects(auth: AuthContext) {
    const r = await this.door.queryRows<{ ids: string[] }[]>`
      SELECT pmo_member_project_ids(${this.userId(auth)}::uuid) AS ids`;
    return { project_ids: r[0]?.ids ?? [] };
  }

  /** GET /pmo/regions */
  async regions(auth: AuthContext) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_regions_json(${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/regions/:id/sites */
  async regionSites(auth: AuthContext, id: string) {
    const regionId = parse(regionIdSchema, Number(id));
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_region_sites_json(${regionId}::int, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/strategies */
  async strategies(auth: AuthContext) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategies_json(${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/strategies/:id */
  async strategy(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/strategies/:id/goals */
  async strategyGoals(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_goals_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/projects/:id/strategic-fit */
  async strategicFit(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategic_fit(${parse(uuidSchema, id)}::uuid) AS j`,
    );
  }

  /** GET /pmo/terminations/:id */
  async termination(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_termination_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/rebalance-runs/:id */
  async rebalanceRun(auth: AuthContext, id: string) {
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_rebalance_run_json(${parse(uuidSchema, id)}::uuid, ${this.userId(auth)}::uuid) AS j`,
    );
  }

  /** GET /pmo/metrics/definitions: the stored dictionary plus the telecom dictionary
   * additions (11613) and their settings, one source for the metrics screen. */
  /** PMO-05/10: stored pmo.telecom_metrics merged over constant defaults. */
  async telecomSettings(): Promise<Record<string, unknown>> {
    const stored = await this.one<Record<string, unknown> | null>(
      this.door.queryRows<{ j: Record<string, unknown> | null }[]>`
        SELECT (SELECT value FROM public.settings WHERE key = 'pmo.telecom_metrics') AS j`)
      .catch(() => null) ?? {};
    return { ...TELECOM_METRICS_SETTINGS, ...stored };
  }

  async metricDefinitions(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const door = await this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_metric_definitions_json() AS j`,
    );
    const telecom = await this.telecomSettings();
    return { ...door, telecom_metrics: TELECOM_METRICS, telecom_metrics_settings: telecom,
      telecom_dictionary: TELECOM_METRICS, telecom_settings: telecom };
  }

  /** POST /pmo/metrics/telecom/assess (compute-only): the same pure math the compute door
   * applies — scope readiness, On-Air rate/forecast, cost per On-Air and goal-link
   * completeness over caller-supplied inputs; a metric without inputs stays null. */
  async telecomMetricsAssess(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const telecomCfg = await this.telecomSettings();
    const b = parse(z.object({
      scope_complete: z.number().min(0).optional(), scope_in_scope: z.number().min(0).optional(),
      on_air_actual: z.number().min(0).optional(), on_air_planned: z.number().min(0).optional(),
      planned_total: z.number().min(0).optional(), trailing_on_air: z.number().min(0).optional(),
      trailing_weeks: z.number().min(0).optional(), horizon_weeks: z.number().min(0).optional(),
      total_cost: z.number().min(0).nullable().optional(),
      goals: z.array(z.object({ investments: z.number().int().min(0), funding_sources: z.number().int().min(0),
        benefits: z.number().int().min(0), projects: z.number().int().min(0) }).strict()).max(1000).optional(),
    }).strict(), raw);
    return {
      ...(b.scope_complete !== undefined && b.scope_in_scope !== undefined
        ? { scope_ready_pct: scopeReadyPct(b.scope_complete, b.scope_in_scope) } : {}),
      ...(b.on_air_actual !== undefined && b.on_air_planned !== undefined
        ? { on_air_rate_pct: onAirRatePct(b.on_air_actual, b.on_air_planned) } : {}),
      ...(b.on_air_actual !== undefined && b.planned_total !== undefined && b.trailing_on_air !== undefined
        ? { on_air_forecast: onAirForecast({ actual: b.on_air_actual, plannedTotal: b.planned_total,
            trailingOnAir: b.trailing_on_air, trailingWeeks: b.trailing_weeks ?? Number(telecomCfg.trailing_rate_weeks ?? TELECOM_METRICS_SETTINGS.trailing_rate_weeks),
            horizonWeeks: b.horizon_weeks ?? Number(telecomCfg.forecast_horizon_weeks ?? TELECOM_METRICS_SETTINGS.forecast_horizon_weeks) }) } : {}),
      ...(b.total_cost !== undefined && b.on_air_actual !== undefined
        ? { cost_per_on_air: costPerOnAir(b.total_cost, b.on_air_actual) } : {}),
      ...(b.goals ? { goals: b.goals.map((g) => ({ gaps: goalLinkGaps(g), fully_linked: goalFullyLinked(g) })),
        goals_linked_pct: goalsLinkedPct(b.goals) } : {}),
    };
  }

  /** GET /pmo/metrics/:key/value?scope=&ref_date= */
  async metricValue(auth: AuthContext, key: string, scope: unknown, refDate: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const scopeKey = parse(scopeKeySchema, scope ?? "all");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_metrics_get(${scopeKey}::text, ${key}::text, ${this.refDate(refDate)}::date) AS j`,
    );
  }

  /** POST /pmo/metrics/compute */
  async metricsCompute(auth: AuthContext, raw: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const b = parse(metricsComputeSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_metrics_compute(${b.scope_key}::text, ${b.ref_date ?? null}::date) AS j`,
    );
  }

  /** GET /pmo/reconciliation?scope=&ref_date= */
  async reconciliation(auth: AuthContext, scope: unknown, refDate: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    const scopeKey = parse(scopeKeySchema, scope ?? "all");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_reconciliation_check(${scopeKey}::text, ${this.refDate(refDate)}::date) AS j`,
    );
  }

  /** GET /pmo/benefit-goal-links?benefit_id= */
  async benefitGoalLinks(auth: AuthContext, benefitId: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefit_goal_links_json(${parse(uuidSchema, benefitId)}::uuid) AS j`,
    );
  }

  /** GET /pmo/benefit-reviews?benefit_id= : read adapter over the benefit_reviews register (#3864), the one review home. */
  async benefitReviews(auth: AuthContext, benefitId: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefit_reviews_json(${parse(uuidSchema, benefitId)}::uuid) AS j`,
    );
  }

  /** GET /pmo/contractor-check?record_id= */
  async contractorCheck(auth: AuthContext, recordId: unknown) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_contractor_check(${parse(uuidSchema, recordId)}::uuid) AS j`,
    );
  }

  /** GET /pmo/alerts?portfolio= : the PMO project alerts plus the alerts strip (#3459/#3350 owners). */
  async alerts(auth: AuthContext, portfolio: unknown) {
    const id = parse(uuidSchema, portfolio);
    const [pmo, strip] = await Promise.all([
      this.one<Record<string, unknown>>(
        this.door.queryRows<{ j: Record<string, unknown> }[]>`
          SELECT pmo_project_alerts_json(${id}::uuid, ${this.userId(auth)}::uuid) AS j`,
      ),
      this.alertsStrip.strip(),
    ]);
    return { ...pmo, strip };
  }

  /**
   * The canonical pmo_settings_json() returns the union PMO document; this endpoint
   * serves only the pmo.settings sections, with version as its ETag version.
   */
  private pmoSettingsView(j: Record<string, unknown>): Record<string, unknown> {
    const { version, export: exp, allocation, reports, rounding, reconciliation, strategy, contracts, metrics, portfolio, updated_at, updated_by } = j;
    return { version, export: exp, allocation, reports, rounding, reconciliation, strategy, contracts, metrics, portfolio, updated_at, updated_by };
  }

  /** GET /settings/pmo */
  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    return this.pmoSettingsView(await this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_settings_json() AS j`,
    ));
  }

  /** PUT /settings/pmo */
  async saveSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(pmoSettingsPutSchema, raw);
    const { reason, ...config } = b;
    return this.pmoSettingsView(await this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT admin_save_pmo_settings(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`,
    ));
  }

  /** POST /pmo/portfolios */
  async createPortfolio(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(portfolioCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_save(NULL::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.is_default ?? false}::boolean, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo/portfolios/:id */
  async updatePortfolio(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const version = parseIfMatch(ifMatch);
    const b = parse(portfolioPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_save(${parse(uuidSchema, id)}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.is_default ?? null}::boolean, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/members */
  async savePortfolioMember(_auth: AuthContext, id: string, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const b = parse(portfolioMemberSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_member_save(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.level}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/portfolios/:id/members/remove */
  async removePortfolioMember(_auth: AuthContext, id: string, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const b = parse(portfolioMemberRemoveSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_portfolio_member_remove(${parse(uuidSchema, id)}::uuid, ${b.user_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/projects */
  async createProject(_auth: AuthContext, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const b = parse(projectCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_save(NULL::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${"draft"}::text, ${b.portfolio_id ?? null}::uuid, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo/projects/:id */
  async updateProject(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const version = parseIfMatch(ifMatch);
    const b = parse(projectPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_save(${parse(uuidSchema, id)}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.status}::text, ${b.portfolio_id ?? null}::uuid, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/projects/:id/sites */
  async assignProjectSite(_auth: AuthContext, id: string, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const b = parse(projectSiteSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_assign_site(${parse(uuidSchema, id)}::uuid, ${b.site_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/projects/:id/sites/remove */
  async unassignProjectSite(_auth: AuthContext, id: string, raw: unknown) {
    // admin.settings, or the own-portfolio operator within the portfolio settings: the SQL door decides
    const b = parse(projectSiteSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_project_unassign_site(${b.site_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/strategies */
  async createStrategy(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(strategyCreateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_save(NULL::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.horizon ?? null}::text, ${"draft"}::text, ${b.reason}::text, NULL::int) AS j`,
    );
  }

  /** PUT /pmo/strategies/:id */
  async updateStrategy(_auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(strategyPutSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_save(${parse(uuidSchema, id)}::uuid, ${b.code}::text, ${b.name_en}::text, ${b.name_ar ?? null}::text, ${b.horizon ?? null}::text, ${b.status}::text, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/strategies/:id/goals */
  async linkStrategyGoal(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(strategyGoalSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_goal_link(${parse(uuidSchema, id)}::uuid, ${b.goal_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/strategies/:id/goals/remove */
  async unlinkStrategyGoal(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(strategyGoalSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_strategy_goal_unlink(${parse(uuidSchema, id)}::uuid, ${b.goal_id}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/projects/:id/activate (DOM-08): direct activation door
   * for a draft project (accepted demand / PMO-created), step-up first;
   * the SQL door checks PMO approve right, creator separation and
   * orchestration readiness only while orchestration is enabled. */
  async activateProject(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown) {
    await this.stepUp.require(auth);
    const version = ifMatch ? parseIfMatch(ifMatch) : null;
    const b = parse(terminateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT project_activate(${parse(uuidSchema, id)}::uuid, ${b.reason}::text, ${version}::int) AS j`,
    );
  }

  /** POST /pmo/projects/:id/terminate */
  async terminateProject(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(terminateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_terminate_project(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/terminations/:id/rerun */
  async rerunTermination(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(terminateSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_termination_rerun(${parse(uuidSchema, id)}::uuid, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/rebalance-runs */
  async createRebalanceRun(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(rebalanceRunSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_rebalance_run_save(${b.strategy_id}::uuid, ${JSON.stringify(b.items)}::jsonb, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/benefit-goal-links */
  async attachBenefitGoal(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(benefitGoalLinkSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefit_goal_attach(${b.benefit_id}::uuid, ${b.goal_id}::uuid, ${b.measurement_source}::text, ${b.reason}::text) AS j`,
    );
  }

  /** POST /pmo/benefit-reviews: neutralized; reviews are written only in the benefit_reviews register (#3864), the SQL door refuses and points there. */
  async saveBenefitReview(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(benefitReviewSchema, raw);
    return this.one<Record<string, unknown>>(
      this.door.queryRows<{ j: Record<string, unknown> }[]>`
        SELECT pmo_benefit_review_save(${b.benefit_id}::uuid, ${b.realized_value}::numeric, ${b.outcome}::text, ${b.next_review_date ?? null}::date, ${b.reason}::text) AS j`,
    );
  }
}
