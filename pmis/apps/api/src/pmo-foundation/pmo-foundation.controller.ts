import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoFoundationService } from "./pmo-foundation.service";

/** The PMO foundation API (contract 0.15.9643, migrations 9643-9646). Reads are gated in SQL by portfolio membership. */
@Controller("pmo")
export class PmoFoundationController {
  constructor(private readonly svc: PmoFoundationService) {}

  private tag(res: Response, r: Record<string, unknown>) {
    if (typeof r.row_version === "number") res.setHeader("ETag", etagHeader(r.row_version));
  }

  @Get("pickers")
  async pickers(
    @Auth() auth: AuthContext,
    @Query("kinds") kinds: string | undefined,
    @Query("q") q: string | undefined,
    @Query("limit") limit: string | undefined,
  ) {
    return this.svc.pickers(auth, kinds, q, limit);
  }

  @Get("portfolios")
  async portfolios(@Auth() auth: AuthContext) {
    return this.svc.portfolios(auth);
  }

  @Post("portfolios")
  async createPortfolio(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createPortfolio(auth, body);
  }

  @Get("portfolios/:id")
  async portfolio(@Auth() auth: AuthContext, @Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.portfolio(auth, id);
    this.tag(res, r);
    return r;
  }

  @Put("portfolios/:id")
  async updatePortfolio(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updatePortfolio(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Get("portfolios/:id/projects")
  async portfolioProjects(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.portfolioProjects(auth, id);
  }

  @Get("portfolios/:id/rollup")
  async portfolioRollup(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Query("ref_date") refDate: string | undefined,
  ) {
    return this.svc.portfolioRollup(auth, id, refDate);
  }

  @Get("portfolios/:id/members")
  async portfolioMembers(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.portfolioMembers(auth, id);
  }

  @Post("portfolios/:id/members")
  async savePortfolioMember(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.savePortfolioMember(auth, id, body);
  }

  @Post("portfolios/:id/members/remove")
  async removePortfolioMember(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.removePortfolioMember(auth, id, body);
  }

  @Get("portfolios/:id/sites")
  async portfolioSites(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.portfolioSites(auth, id);
  }

  @Get("projects")
  async projects(@Auth() auth: AuthContext) {
    return this.svc.projects(auth);
  }

  @Post("projects")
  async createProject(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createProject(auth, body);
  }

  @Get("projects/:id")
  async project(@Auth() auth: AuthContext, @Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.project(auth, id);
    this.tag(res, r);
    return r;
  }

  @Put("projects/:id")
  async updateProject(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateProject(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Get("projects/:id/strategic-fit")
  async strategicFit(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.strategicFit(auth, id);
  }

  @Post("projects/:id/sites")
  async assignProjectSite(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.assignProjectSite(auth, id, body);
  }

  @Post("projects/:id/sites/remove")
  async unassignProjectSite(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.unassignProjectSite(auth, id, body);
  }

  @Post("projects/:id/activate")
  async activateProject(@Auth() auth: AuthContext, @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.activateProject(auth, id, ifMatch, body);
  }

  @Post("projects/:id/terminate")
  async terminateProject(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.terminateProject(auth, id, body);
  }

  @Get("member-projects")
  async memberProjects(@Auth() auth: AuthContext) {
    return this.svc.memberProjects(auth);
  }

  @Get("regions")
  async regions(@Auth() auth: AuthContext) {
    return this.svc.regions(auth);
  }

  @Get("regions/:id/sites")
  async regionSites(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.regionSites(auth, id);
  }

  @Get("strategies")
  async strategies(@Auth() auth: AuthContext) {
    return this.svc.strategies(auth);
  }

  @Post("strategies")
  async createStrategy(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createStrategy(auth, body);
  }

  @Get("strategies/:id")
  async strategy(@Auth() auth: AuthContext, @Param("id") id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.strategy(auth, id);
    this.tag(res, r);
    return r;
  }

  @Put("strategies/:id")
  async updateStrategy(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateStrategy(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Get("strategies/:id/goals")
  async strategyGoals(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.strategyGoals(auth, id);
  }

  @Post("strategies/:id/goals")
  async linkStrategyGoal(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.linkStrategyGoal(auth, id, body);
  }

  @Post("strategies/:id/goals/remove")
  async unlinkStrategyGoal(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.unlinkStrategyGoal(auth, id, body);
  }

  @Get("terminations/:id")
  async termination(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.termination(auth, id);
  }

  @Post("terminations/:id/rerun")
  async rerunTermination(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.rerunTermination(auth, id, body);
  }

  @Post("rebalance-runs")
  async createRebalanceRun(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createRebalanceRun(auth, body);
  }

  @Get("rebalance-runs/:id")
  async rebalanceRun(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.rebalanceRun(auth, id);
  }

  @Get("metrics/definitions")
  async metricDefinitions(@Auth() auth: AuthContext) {
    return this.svc.metricDefinitions(auth);
  }

  @Get("metrics/:key/value")
  async metricValue(
    @Auth() auth: AuthContext,
    @Param("key") key: string,
    @Query("scope") scope: string | undefined,
    @Query("ref_date") refDate: string | undefined,
  ) {
    return this.svc.metricValue(auth, key, scope, refDate);
  }

  @Post("metrics/telecom/assess")
  async telecomMetricsAssess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.telecomMetricsAssess(auth, body);
  }

  @Post("metrics/compute")
  async metricsCompute(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.metricsCompute(auth, body);
  }

  @Get("reconciliation")
  async reconciliation(
    @Auth() auth: AuthContext,
    @Query("scope") scope: string | undefined,
    @Query("ref_date") refDate: string | undefined,
  ) {
    return this.svc.reconciliation(auth, scope, refDate);
  }

  @Get("benefit-goal-links")
  async benefitGoalLinks(@Auth() auth: AuthContext, @Query("benefit_id") benefitId: string | undefined) {
    return this.svc.benefitGoalLinks(auth, benefitId);
  }

  @Post("benefit-goal-links")
  async attachBenefitGoal(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.attachBenefitGoal(auth, body);
  }

  @Get("benefit-reviews")
  async benefitReviews(@Auth() auth: AuthContext, @Query("benefit_id") benefitId: string | undefined) {
    return this.svc.benefitReviews(auth, benefitId);
  }

  @Post("benefit-reviews")
  async saveBenefitReview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveBenefitReview(auth, body);
  }

  @Get("contractor-check")
  async contractorCheck(@Auth() auth: AuthContext, @Query("record_id") recordId: string | undefined) {
    return this.svc.contractorCheck(auth, recordId);
  }

  @Get("alerts")
  async alerts(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.alerts(auth, portfolio);
  }
}
