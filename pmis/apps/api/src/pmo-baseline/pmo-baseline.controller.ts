import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { PmoBaselineService } from "./pmo-baseline.service";

/**
 * PMO bundle J-3 (migrations 9680-9686): the baseline and measurement surface. Reads of the
 * Settings page need admin.settings view (enforced in the service); the per-site reads need sites
 * view in the site's region. Writes go through the guarded database writers (System Admin,
 * reason, audited). Approve, cost matching and period close additionally require a fresh step-up
 * (401 step_up_required otherwise). Earned value is never a misleading zero: when its inputs are
 * missing the status is 'unavailable' with reasons, and the operational progress keeps running
 * beside it. Nothing here activates JOBS, SMTP or VAPID, and nothing here caps projects.
 */
@Controller("pmo-baseline")
export class PmoBaselineController {
  constructor(private readonly svc: PmoBaselineService) {}

  @Get("status")
  status(@Query("project_id") projectId?: string) {
    // Engines guard 10 (routes only shrink): the project initiation
    // orchestration readiness read rides this existing door as
    // ?project_id=<uuid> instead of a new route; the database door keeps
    // its membership/System-Admin check, and no baseline counters or
    // settings are returned on that read.
    return projectId ? this.svc.orchestrationReadiness(projectId) : this.svc.status();
  }

  @Get("versions")
  versions() {
    return this.svc.versions();
  }

  @Get("versions/:id")
  version(@Param("id") id: string) {
    return this.svc.version(id);
  }

  @Post("versions/draft")
  createDraft(@Body() body: unknown) {
    return this.svc.createDraft(body);
  }

  @Post("versions/:id/entries")
  @HttpCode(200)
  saveEntry(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveEntry(id, body);
  }

  @Post("versions/:id/approve")
  @HttpCode(200)
  approve(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.approve(auth, id, body);
  }

  @Post("versions/:id/costs")
  @HttpCode(200)
  saveCost(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveCost(id, body);
  }

  @Post("versions/:id/match-costs")
  @HttpCode(200)
  matchCosts(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.matchCosts(auth, id, body);
  }

    @Get("evm/settings")
  evmSettings() { return this.svc.evmSettings(); }

  @Post("evm/settings")
  @HttpCode(200)
  saveEvmSettings(@Body() body: unknown) { return this.svc.saveEvmSettings(body); }

  @Get("evm/:site_id")
  evm(@Param("site_id") siteId: string) {
    return this.svc.evm(siteId);
  }

  @Get("evm/:site_id/availability")
  evmAvailability(@Param("site_id") siteId: string) {
    return this.svc.evmAvailability(siteId);
  }

  @Get("progress/:site_id")
  taskProgress(@Param("site_id") siteId: string) {
    return this.svc.taskProgress(siteId);
  }

  @Get("actuals/:site_id")
  actuals(@Param("site_id") siteId: string) {
    return this.svc.actuals(siteId);
  }

  @Get("periods")
  periods() {
    return this.svc.periods();
  }

  @Get("periods/match")
  matchPeriod(@Query() query: Record<string, unknown>) {
    return this.svc.matchPeriod(query);
  }

  @Post("periods")
  savePeriod(@Body() body: unknown) {
    return this.svc.savePeriod(body);
  }

  @Post("periods/:id/close")
  @HttpCode(200)
  closePeriod(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.closePeriod(auth, id, body);
  }

  @Post("person-rates")
  @HttpCode(200)
  savePersonRate(@Body() body: unknown) {
    return this.svc.savePersonRate(body);
  }

  @Get("scenarios")
  scenarios() {
    return this.svc.scenarios();
  }

  @Get("scenarios/:id")
  scenario(@Param("id") id: string) {
    return this.svc.scenario(id);
  }

  @Post("scenarios")
  createScenario(@Body() body: unknown) {
    return this.svc.createScenario(body);
  }

  @Post("scenarios/:id/links")
  @HttpCode(200)
  linkScenario(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.linkScenario(id, body);
  }

  @Post("scenarios/:id/status")
  @HttpCode(200)
  setScenarioStatus(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.setScenarioStatus(id, body);
  }

  @Get("counters")
  counters() {
    return this.svc.counters();
  }

  @Post("rollup")
  @HttpCode(200)
  rollup(@Body() body: unknown) {
    return this.svc.rollup(body);
  }

  // --- EVM control accounts (9923): settings routes are declared above evm/:site_id (RUN-03) ---
  @Get("evm")
  evmOverview() { return this.svc.evmOverview(); }

  @Get("plc-tolerance/settings")
  plcToleranceSettings() { return this.svc.plcToleranceSettings(); }

  @Post("plc-tolerance/settings")
  @HttpCode(200)
  savePlcToleranceSettings(@Body() body: unknown) { return this.svc.savePlcToleranceSettings(body); }

  @Post("plc-tolerance/assess")
  @HttpCode(200)
  plcToleranceAssess(@Body() body: unknown) { return this.svc.plcToleranceAssess(body); }

  @Get("plc-governance/settings")
  plcGovernanceSettings() { return this.svc.plcGovernanceSettings(); }

  @Post("plc-governance/settings")
  @HttpCode(200)
  savePlcGovernanceSettings(@Body() body: unknown) { return this.svc.savePlcGovernanceSettings(body); }

  @Post("plc-governance/assess")
  @HttpCode(200)
  plcGovernanceAssess(@Body() body: unknown) { return this.svc.plcGovernanceAssess(body); }


  // --- PMI uncertainty simulation (topic 12, migration 12113): dry only ---
  @Get("pmi-uncertainty/settings")
  pmiUncertaintySettings() { return this.svc.pmiUncertaintySettings(); }

  @Post("pmi-uncertainty/settings")
  @HttpCode(200)
  savePmiUncertaintySettings(@Body() body: unknown) { return this.svc.savePmiUncertaintySettings(body); }

  @Post("pmi-uncertainty/simulate")
  @HttpCode(200)
  pmiUncertaintySimulate(@Body() body: unknown) { return this.svc.pmiUncertaintySimulate(body); }

  // --- PLC-063..071 persisted lifecycle (migration 12078) ---
  @Post("plc-governance/decisions")
  @HttpCode(201)
  plcDecisionOpen(@Body() body: unknown) { return this.svc.plcDecisionOpen(body); }

  @Get("plc-governance/decisions")
  plcDecisionList(@Query("status") status: string | undefined) { return this.svc.plcDecisionList(status); }

  @Get("plc-governance/decisions/:id")
  plcDecisionGet(@Param("id") id: string) { return this.svc.plcDecisionGet(id); }

  @Post("plc-governance/decisions/:id/vote")
  @HttpCode(200)
  plcDecisionVote(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.plcDecisionVote(auth, id, body);
  }

  @Post("plc-governance/delegations")
  @HttpCode(201)
  plcDelegationCreate(@Body() body: unknown) { return this.svc.plcDelegationCreate(body); }

  @Get("plc-governance/delegations")
  plcDelegationList() { return this.svc.plcDelegationList(); }

  @Post("plc-governance/delegations/:id/revoke")
  @HttpCode(200)
  plcDelegationRevoke(@Param("id") id: string, @Body() body: unknown) { return this.svc.plcDelegationRevoke(id, body); }

  @Post("plc-governance/alternates")
  @HttpCode(201)
  plcAlternateCreate(@Body() body: unknown) { return this.svc.plcAlternateCreate(body); }

  @Get("plc-governance/alternates")
  plcAlternateList() { return this.svc.plcAlternateList(); }

  @Post("plc-governance/alternates/:id/activate")
  @HttpCode(200)
  plcAlternateActivate(@Param("id") id: string, @Body() body: unknown) { return this.svc.plcAlternateActivate(id, body); }

  @Post("plc-governance/revocations")
  @HttpCode(201)
  plcRevocationCreate(@Body() body: unknown) { return this.svc.plcRevocationCreate(body); }

  @Get("plc-governance/revocations")
  plcRevocationList() { return this.svc.plcRevocationList(); }

  @Post("plc-governance/tick")
  @HttpCode(200)
  plcGovernanceTick() { return this.svc.plcGovernanceTick(); }

  @Post("plc-tolerance/deviations")
  @HttpCode(201)
  plcDeviationOpen(@Body() body: unknown) { return this.svc.plcDeviationOpen(body); }

  @Get("plc-tolerance/deviations")
  plcDeviationList(@Query("status") status: string | undefined) { return this.svc.plcDeviationList(status); }

  @Get("plc-tolerance/deviations/:id")
  plcDeviationGet(@Param("id") id: string) { return this.svc.plcDeviationGet(id); }

  @Post("plc-tolerance/deviations/:id/settle")
  @HttpCode(200)
  plcDeviationSettle(@Param("id") id: string, @Body() body: unknown) { return this.svc.plcDeviationSettle(id, body); }

  @Post("plc-budget/assess")
  @HttpCode(200)
  plcBudgetAssess(@Body() body: unknown) { return this.svc.plcBudgetAssess(body); }

  @Post("procurement-match/assess")
  @HttpCode(200)
  procurementMatchAssess(@Body() body: unknown) { return this.svc.procurementMatchAssess(body); }

  @Post("plc-budget/budgets")
  @HttpCode(201)
  plcBudgetCreate(@Body() body: unknown) { return this.svc.plcBudgetCreate(body); }

  @Get("plc-budget/budgets")
  plcBudgetList() { return this.svc.plcBudgetList(); }

  @Get("plc-budget/budgets/:id")
  plcBudgetGet(@Param("id") id: string) { return this.svc.plcBudgetGet(id); }

  @Post("plc-budget/budgets/:id/drawdown")
  @HttpCode(200)
  plcReserveDrawdown(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.plcReserveDrawdown(id, body);
  }

  @Post("plc-business-case-finance/assess")
  @HttpCode(200)
  plcBusinessCaseFinanceAssess(@Body() body: unknown) {
    return this.svc.plcBusinessCaseFinanceAssess(body);
  }

  @Post("plc-governance/layer")
  @HttpCode(200)
  plcGovernanceLayerResolve(@Body() body: unknown) {
    return this.svc.plcGovernanceLayerResolve(body);
  }

  @Post("evm-records/:kind")
  @HttpCode(200)
  saveEvm(@Param("kind") kind: string, @Body() body: unknown) { return this.svc.saveEvm(kind, body); }

}
