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
  status() {
    return this.svc.status();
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

  // --- EVM control accounts (9923) ---
  @Get("evm/settings")
  evmSettings() { return this.svc.evmSettings(); }

  @Post("evm/settings")
  @HttpCode(200)
  saveEvmSettings(@Body() body: unknown) { return this.svc.saveEvmSettings(body); }

  @Get("evm")
  evm() { return this.svc.evm(); }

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

  @Post("evm/:kind")
  @HttpCode(200)
  saveEvm(@Param("kind") kind: string, @Body() body: unknown) { return this.svc.saveEvm(kind, body); }

}
