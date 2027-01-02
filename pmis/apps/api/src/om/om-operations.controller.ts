import { Body, Controller, Delete, Get, Param, Post, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { OmOperationsService } from "./om-operations.service";
import { OmOssEnergyService } from "./om-oss-energy.service";
import { OmPermitsService } from "./om-permits.service";

/** O&M operations (migration 999724, carrier 5/8) over corrective_work_orders; no parallel register. */
@Controller("om/operations")
export class OmOperationsController {
  constructor(
    private readonly svc: OmOperationsService,
    private readonly ossEnergy: OmOssEnergyService,
    private readonly permits: OmPermitsService,
  ) {}

  @Get("board")
  board(@Auth() auth: AuthContext) { return this.svc.board(auth); }

  @Get("assets")
  assets(@Query("site_id") siteId: string) { return this.svc.assetsForSite(siteId); }

  @Post("faults")
  createFault(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createFault(auth, body); }

  @Post("tickets/:id/transition")
  transition(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post("sla/sweep")
  slaSweep(@Auth() auth: AuthContext) { return this.svc.slaSweep(auth); }

  @Post("pm/generate-due")
  generatePmDue(@Auth() auth: AuthContext) { return this.svc.generatePmDue(auth); }

  @Post("pm-plans")
  savePmPlan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.savePmPlan(auth, body); }

  @Post("pm-plans/:id/generate")
  generatePm(@Auth() auth: AuthContext, @Param("id") id: string) { return this.svc.generatePm(auth, id); }

  @Post("noc-events")
  ingestNoc(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.ingestNoc(auth, body); }

  @Post("oncall-shifts")
  saveOncall(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveOncall(auth, body); }

  @Post("oncall-shifts/:id/ack")
  ackOncall(@Auth() auth: AuthContext, @Param("id") id: string) { return this.svc.ackOncall(auth, id); }

  @Post("runbooks")
  saveRunbook(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveRunbook(auth, body); }

  @Post("skills")
  saveSkill(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSkill(auth, body); }

  @Post("oss-alarms")
  ingestOssAlarm(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.ossEnergy.ingestOssAlarm(auth, body);
  }

  @Post("telemetry-readings")
  ingestReading(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.ossEnergy.ingestReading(auth, body);
  }

  @Post("telemetry-degradation/sweep")
  degradationSweep(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.ossEnergy.degradationSweep(auth, body);
  }

  @Post("decommission-refresh")
  decommissionRefresh(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.ossEnergy.decommissionRefresh(auth, body);
  }

  @Get("energy-summary")
  energySummary(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.ossEnergy.energySummary(auth, query);
  }

  @Get("permits-board")
  permitsBoard(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.permits.board(auth, query);
  }

  @Post("permits")
  savePermit(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.permits.savePermit(auth, body);
  }

  @Post("permits/expiry-sweep")
  permitsExpirySweep(@Auth() auth: AuthContext) { return this.permits.expirySweep(auth); }

  @Post("ptw")
  savePtw(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.permits.savePtw(auth, body);
  }

  @Post("windows")
  saveWindow(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.permits.saveWindow(auth, body);
  }
  @Delete("tickets/:id")
  deleteTicket(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "ticket", id);
  }

  @Delete("pm-plans/:id")
  deletePmPlan(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "pm_plan", id);
  }

  @Delete("noc-events/:id")
  deleteNocEvent(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "noc_event", id);
  }

  @Delete("oncall-shifts/:id")
  deleteOncall(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "oncall_shift", id);
  }

  @Delete("runbooks/:id")
  deleteRunbook(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "runbook", id);
  }

  @Delete("skills/:id")
  deleteSkill(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.deleteEntity(auth, "skill", id);
  }

  @Delete("telemetry-readings/:id")
  deleteReading(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.ossEnergy.deleteReading(auth, id);
  }

  @Delete("permits/:id")
  deletePermit(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.permits.deleteEntity(auth, "permit", id);
  }

  @Delete("ptw/:id")
  deletePtw(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.permits.deleteEntity(auth, "ptw", id);
  }

  @Delete("windows/:id")
  deleteWindow(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.permits.deleteEntity(auth, "window", id);
  }
}
