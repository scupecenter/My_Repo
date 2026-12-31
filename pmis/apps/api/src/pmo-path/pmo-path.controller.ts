import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoPathService } from "./pmo-path.service";

/** The PMO path and automation API (contract 0.15.9670, migrations 9670-9677). */
@Controller("pmo")
export class PmoPathController {
  constructor(private readonly svc: PmoPathService) {}

  private tag(res: Response, r: Record<string, unknown>) {
    if (typeof r.row_version === "number") res.setHeader("ETag", etagHeader(r.row_version));
  }

  @Post("demands/:id/accept")
  @HttpCode(200)
  async acceptDemand(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.acceptDemand(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("demands/project-drain")
  @HttpCode(200)
  async drainProjects(@Auth() auth: AuthContext) {
    return this.svc.drainProjects(auth);
  }

  @Get("demands/:id/project")
  async demandProject(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.demandProject(auth, id);
  }

  @Get("intake-capacity")
  async intakeCapacity(
    @Auth() auth: AuthContext,
    @Query("site_id") siteId: string | undefined,
    @Query("amount") amount: string | undefined,
  ) {
    return this.svc.intakeCapacity(auth, siteId, amount);
  }

  @Get("demands/dedupe-check")
  async dedupeCheck(
    @Auth() auth: AuthContext,
    @Query("site_id") siteId: string | undefined,
    @Query("title") title: string | undefined,
    @Query("requested_by") requestedBy: string | undefined,
  ) {
    return this.svc.dedupeCheck(auth, siteId, title, requestedBy ?? auth.user.id);
  }

  @Get("demands/:id/funding-quorum")
  async fundingQuorum(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.fundingQuorum(auth, id);
  }

  @Get("demands/:id/funding-deciders")
  async fundingDeciders(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.fundingDeciders(auth, id);
  }

  @Get("gate-decisions/:id")
  async gateDecision(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.gateDecision(auth, id);
  }

  @Post("gate-decisions/:id/notify")
  @HttpCode(200)
  async notifyGateDecision(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.notifyGateDecision(auth, id);
  }

  @Get("gate-decisions/:id/deliveries")
  async gateDeliveries(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.gateDeliveries(auth, id);
  }

  @Get("gate-executions")
  async gateExecutions(@Auth() auth: AuthContext, @Query("state") state?: string) {
    return this.svc.gateExecutions(auth, state);
  }

  @Post("gate-decisions/:id/execution-complete")
  @HttpCode(200)
  async completeGateExecution(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.completeGateExecution(auth, id, body);
  }

  @Get("gate-due")
  async gateDue(@Auth() auth: AuthContext) {
    return this.svc.gateDue(auth);
  }

  @Post("gate-due")
  async saveGateDue(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveGateDue(auth, body);
  }

  @Get("automation/kinds")
  async automationKinds(@Auth() auth: AuthContext) {
    return this.svc.automationKinds(auth);
  }

  @Get("automation/flows")
  async automationFlows(@Auth() auth: AuthContext) {
    return this.svc.automationFlows(auth);
  }

  @Post("automation/flows")
  async registerAutomationFlow(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.registerAutomationFlow(auth, body);
  }

  @Post("automation/flows/:id/enable")
  @HttpCode(200)
  async setAutomationFlowEnabled(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.setAutomationFlowEnabled(auth, id, body);
  }

  @Post("automation/emit")
  @HttpCode(200)
  async emitAutomation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.emitAutomation(auth, body);
  }

  @Get("ticks")
  async ticks(@Auth() auth: AuthContext) {
    return this.svc.ticks(auth);
  }

  @Post("ticks/run-all")
  @HttpCode(200)
  async runAllTicks(@Auth() auth: AuthContext) {
    return this.svc.runAllTicks(auth);
  }

  @Post("ticks/job/enable")
  @HttpCode(200)
  async setTicksJobEnabled(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setTicksJobEnabled(auth, body);
  }

  @Post("ticks/:code/run")
  @HttpCode(200)
  async runTick(@Auth() auth: AuthContext, @Param("code") code: string) {
    return this.svc.runTick(auth, code);
  }

  @Post("ticks/:code/enable")
  @HttpCode(200)
  async setTickEnabled(@Auth() auth: AuthContext, @Param("code") code: string, @Body() body: unknown) {
    return this.svc.setTickEnabled(auth, code, body);
  }

  @Get("portfolio-reviews")
  async portfolioReviews(@Auth() auth: AuthContext) {
    return this.svc.portfolioReviews(auth);
  }

  @Post("portfolio-reviews/:id/decide")
  @HttpCode(200)
  async decidePortfolioReview(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.decidePortfolioReview(auth, id, body);
  }

  @Get("governance/types")
  async governanceTypes(@Auth() auth: AuthContext) {
    return this.svc.governanceTypes(auth);
  }

  @Get("governance/route")
  async governanceRoute(
    @Auth() auth: AuthContext,
    @Query("subject_kind") subjectKind: string | undefined,
    @Query("subject_id") subjectId: string | undefined,
    @Query("area") area: string | undefined,
  ) {
    return this.svc.governanceRoute(auth, subjectKind, subjectId, area);
  }

  @Get("portfolios/:id/board")
  async board(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.board(auth, id);
  }

  @Post("portfolios/:id/board")
  async saveBoardMember(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveBoardMember(auth, id, body);
    res.status(r.created === true ? 201 : 200);
    return r;
  }

  @Post("portfolios/:id/board/remove")
  @HttpCode(200)
  async removeBoardMember(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.removeBoardMember(auth, id, body);
  }

  @Get("maturity")
  async maturity(
    @Auth() auth: AuthContext,
    @Query("scope") scope: string | undefined,
    @Query("site_id") siteId: string | undefined,
    @Query("portfolio_id") portfolioId: string | undefined,
  ) {
    return this.svc.maturity(auth, scope, siteId, portfolioId);
  }

  @Post("maturity/assess")
  async assessMaturity(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessMaturity(auth, body);
  }

  @Get("approval-areas")
  async approvalAreas(@Auth() auth: AuthContext) {
    return this.svc.approvalAreas(auth);
  }

  @Get("settlements")
  async settlements(@Auth() auth: AuthContext) {
    return this.svc.settlements(auth);
  }

  @Post("settlements/:id/settle")
  @HttpCode(200)
  async settleSettlement(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.settleSettlement(auth, id, body);
  }

  @Get("reconciliation-runs")
  async reconciliationRuns(@Auth() auth: AuthContext) {
    return this.svc.reconciliationRuns(auth);
  }

  /** PLC-001..PLC-016: the numbered template reference (read-only). */
  @Get("plc/template")
  async plcTemplate(@Auth() auth: AuthContext) {
    return this.svc.plcTemplateCatalogue(auth);
  }

  /** PLC-009: preview the template before selection; writes nothing. */
  @Post("plc/template/preview")
  @HttpCode(200)
  async plcTemplatePreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcTemplatePreview(auth, body);
  }

  /** PLC-010..PLC-016: preview the project copy, diff and freeze. */
  @Post("plc/project-copy/preview")
  @HttpCode(200)
  async plcProjectCopyPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcProjectCopyPreview(auth, body);
  }

  /** Approval of the project copy: stores its pinned Site Hub definition (12416). */
  @Post("plc/project-copy/approve")
  @HttpCode(200)
  async plcProjectCopyApprove(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcProjectCopyApprove(auth, body);
  }

  /** PLC-079..PLC-105: the numbered trigger/automation reference (read-only). */
  @Get("plc/automation")
  async plcAutomation(@Auth() auth: AuthContext) {
    return this.svc.plcAutomationCatalogue(auth);
  }

  /** PLC-079/080/082/083/086/101: preview the one confirmed event; writes nothing. */
  @Post("plc/automation/event/preview")
  @HttpCode(200)
  async plcAutomationEventPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcAutomationEventPreview(auth, body);
  }

  /** PLC-081/084/085/087..PLC-091: trigger plans, compute-only. */
  @Post("plc/automation/trigger/plan")
  @HttpCode(200)
  async plcAutomationTriggerPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcAutomationTriggerPlan(auth, body);
  }

  /** PLC-092..PLC-100, PLC-102..PLC-105: full-automation plans, compute-only. */
  @Post("plc/automation/plan")
  @HttpCode(200)
  async plcAutomationPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcAutomationPlan(auth, body);
  }

  /** Site Hub slice 3: generation guard plan, compute-only. */
  @Post("plc/site-hub/automation/plan")
  @HttpCode(200)
  async siteHubAutomationPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.siteHubAutomationPlan(auth, body);
  }

  /** Site Hub slice 3: one source-write event through the existing intake. */
  @Post("plc/site-hub/automation/source-event")
  @HttpCode(200)
  async siteHubSourceEvent(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.siteHubSourceEvent(auth, body);
  }

  /** PLC-074..PLC-078: the numbered relations reference (read-only). */
  @Get("plc/relations")
  async plcRelations(@Auth() auth: AuthContext) {
    return this.svc.plcRelationsCatalogue(auth);
  }

  /** PLC-074..PLC-078: relation plans, compute-only. */
  @Post("plc/relations/plan")
  @HttpCode(200)
  async plcRelationsPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcRelationsPlan(auth, body);
  }

  /** Topics 1/3/4/5/6/10: trace, charter, handover/closure reference. */
  @Get("plc/trace")
  async plcTrace(@Auth() auth: AuthContext) {
    return this.svc.plcTraceCatalogue(auth);
  }

  /** Topics 1/3/4: trace chain, version change, charter, handover plan. */
  @Post("plc/trace/plan")
  @HttpCode(200)
  async plcTracePlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.plcTracePlan(auth, body);
  }

  @Get("path/metrics")
  async pathMetrics(@Auth() auth: AuthContext) {
    return this.svc.pathMetrics(auth);
  }
}
