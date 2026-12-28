import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoFeaturesService } from "./pmo-features.service";

/** The PMO missing-features API (contract 0.15.9690, migrations 9690-9699, H-01..H-16). Reads are gated in SQL by portfolio membership. */
@Controller("pmo-features")
export class PmoFeaturesController {
  constructor(private readonly svc: PmoFeaturesService) {}

  private tag(res: Response, r: Record<string, unknown>) {
    if (typeof r.row_version === "number") res.setHeader("ETag", etagHeader(r.row_version));
  }

  @Get("refs")
  async refs(@Auth() auth: AuthContext) {
    return this.svc.refs(auth);
  }

  @Get("programmes")
  async programmes(@Auth() auth: AuthContext) {
    return this.svc.programmes(auth);
  }

  @Post("programmes")
  async createProgramme(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createProgramme(auth, body);
  }

  @Get("programmes/:id")
  async programme(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programme(auth, id);
  }

  @Put("programmes/:id")
  async updateProgramme(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateProgramme(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("programmes/:id/projects")
  @HttpCode(200)
  async addProgrammeProject(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.addProgrammeProject(auth, id, body);
  }

  @Post("programmes/:id/projects/remove")
  @HttpCode(200)
  async removeProgrammeProject(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.removeProgrammeProject(auth, id, body);
  }

  @Get("programmes/:id/rollup")
  async programmeRollup(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programmeRollup(auth, id);
  }

  // Programs part 1 core/security (999770): scoped roles, benefits link,
  // one platform scope, reconciled portfolio rollup. The SQL doors check
  // the program scope; an invisible program answers 404.
  @Get("programmes/:id/assignments")
  async programmeAssignments(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programmeAssignments(auth, id);
  }

  @Post("programmes/:id/assignments")
  @HttpCode(200)
  async saveProgrammeAssignment(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveProgrammeAssignment(auth, id, body);
  }

  @Post("programmes/:id/assignments/remove")
  @HttpCode(200)
  async removeProgrammeAssignment(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.removeProgrammeAssignment(auth, id, body);
  }

  @Get("programmes/:id/benefits")
  async programmeBenefits(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programmeBenefits(auth, id);
  }

  @Post("programmes/:id/benefits")
  @HttpCode(200)
  async attachProgrammeBenefit(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.attachProgrammeBenefit(auth, id, body);
  }

  @Post("programmes/:id/benefits/remove")
  @HttpCode(200)
  async detachProgrammeBenefit(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.detachProgrammeBenefit(auth, id, body);
  }

  @Get("programmes/:id/options")
  async programmeOptions(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programmeOptions(auth, id);
  }

  @Get("programmes/:id/platform-scope")
  async programmePlatformScope(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.programmePlatformScope(auth, id);
  }

  @Get("programmes/portfolio/:portfolioId/rollup")
  async portfolioProgrammesRollup(@Auth() auth: AuthContext, @Param("portfolioId") portfolioId: string) {
    return this.svc.portfolioProgrammesRollup(auth, portfolioId);
  }

  @Get("dependencies")
  async dependencies(@Auth() auth: AuthContext, @Query("project_id") projectId: string | undefined) {
    return this.svc.dependencies(auth, projectId);
  }

  @Post("dependencies")
  async createDependency(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createDependency(auth, body);
  }

  @Get("dependencies/board")
  async dependencyBoard(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.dependencyBoard(auth, portfolio);
  }

  @Get("dependencies/:id")
  async dependency(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.dependency(auth, id);
  }

  @Put("dependencies/:id")
  async updateDependency(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateDependency(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("dependencies/:id/propagate")
  @HttpCode(200)
  async propagateDependency(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.propagateDependency(auth, id, body);
  }

  @Get("dependencies/:id/closure")
  async dependencyClosure(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.dependencyClosure(auth, id);
  }

  @Get("change-boards")
  async changeBoards(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.changeBoards(auth, portfolio);
  }

  @Post("change-boards")
  async createChangeBoard(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createChangeBoard(auth, body);
  }

  @Post("change-boards/:id/members")
  @HttpCode(200)
  async saveCcbMember(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveCcbMember(auth, id, body);
  }

  @Get("changes")
  async changes(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.changes(auth, q);
  }

  @Post("changes")
  async createChange(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createChange(auth, body);
  }

  @Get("changes/:id")
  async change(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.change(auth, id);
  }

  @Put("changes/:id")
  async updateChange(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateChange(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("changes/:id/decide")
  @HttpCode(200)
  async decideChange(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.decideChange(auth, id, body);
  }

  @Post("changes/enforce")
  @HttpCode(200)
  async enforceGate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.enforceGate(auth, body);
  }

  @Post("changes/refreeze")
  @HttpCode(200)
  async refreezeBaseline(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.refreezeBaseline(auth, body);
  }

  @Get("plc-change/settings")
  async plcChangeSettings(@Auth() auth: AuthContext) {
    return this.svc.plcChangeSettings(auth);
  }

  @Post("plc-change/assess")
  @HttpCode(200)
  async assessPlcChange(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessPlcChange(auth, body);
  }

  @Post("initiation/context-assess")
  @HttpCode(200)
  async assessInitiationContext(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessInitiationContext(auth, body);
  }

  @Post("initiation/context-apply")
  @HttpCode(200)
  async applyInitiationContext(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.applyInitiationContext(auth, body);
  }

  @Post("initiation/communications/release")
  @HttpCode(200)
  async releaseInitiationCommunication(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.releaseInitiationCommunication(auth, body);
  }

  @Post("initiation/context/:id/undo")
  @HttpCode(200)
  async undoInitiationContext(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.svc.undoInitiationContext(auth, id, body);
  }

  @Get("change-log")
  async changeLog(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.changeLog(auth, portfolio);
  }

  @Post("monte-carlo/runs")
  @HttpCode(200)
  async createMonteCarloRun(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createMonteCarloRun(auth, body);
  }

  @Get("monte-carlo/runs")
  async monteCarloRuns(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.monteCarloRuns(auth, portfolio);
  }

  @Get("monte-carlo/runs/:id")
  async monteCarloRun(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.monteCarloRun(auth, id);
  }

  @Get("scenarios")
  async scenarios(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.scenarios(auth, portfolio);
  }

  @Post("scenarios")
  async createScenario(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createScenario(auth, body);
  }

  @Get("scenarios/:id")
  async scenario(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.scenario(auth, id);
  }

  @Put("scenarios/:id")
  async updateScenario(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateScenario(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("scenarios/:id/projects")
  @HttpCode(200)
  async saveScenarioProject(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveScenarioProject(auth, id, body);
  }

  @Post("scenarios/:id/optimize")
  @HttpCode(200)
  async optimizeScenario(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.optimizeScenario(auth, id, body);
  }

  @Get("optimization-runs/:id")
  async optimizationRun(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.optimizationRun(auth, id);
  }

  @Post("capacity/allocations")
  @HttpCode(200)
  async saveCapacityAllocation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveCapacityAllocation(auth, body);
  }

  @Get("capacity/heatmap")
  async capacityHeatmaps(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.capacityHeatmaps(auth, portfolio);
  }

  @Post("capacity/heatmap/compute")
  @HttpCode(200)
  async computeCapacityHeatmap(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.computeCapacityHeatmap(auth, body);
  }

  @Post("capacity/forecast")
  @HttpCode(200)
  async createCapacityForecast(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createCapacityForecast(auth, body);
  }

  @Get("capacity/forecasts")
  async capacityForecasts(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.capacityForecasts(auth, portfolio);
  }

  @Post("ai/forecasts/compute")
  @HttpCode(200)
  async computeAiForecast(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.computeAiForecast(auth, body);
  }

  @Post("ai/forecasts")
  async saveAiForecast(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveAiForecast(auth, body);
  }

  @Get("ai/forecasts")
  async aiForecasts(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.aiForecasts(auth, q);
  }

  @Post("ai/next-actions")
  async createAiNextAction(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createAiNextAction(auth, body);
  }

  @Get("ai/next-actions")
  async aiNextActions(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.aiNextActions(auth, q);
  }

  @Put("ai/next-actions/:id")
  async updateAiNextAction(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateAiNextAction(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("ai/assistant")
  @HttpCode(200)
  async aiAssistant(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.aiAssistant(auth, body);
  }

  @Post("ai/assist-links")
  @HttpCode(200)
  async linkAiAssist(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.linkAiAssist(auth, body);
  }

  @Get("stakeholders")
  async stakeholders(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.stakeholders(auth, q);
  }

  @Post("stakeholders")
  async createStakeholder(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createStakeholder(auth, body);
  }

  @Put("stakeholders/:id")
  async updateStakeholder(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateStakeholder(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Get("stakeholder-map")
  async stakeholderMap(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.stakeholderMap(auth, portfolio);
  }

  @Get("communication-plans")
  async commsPlans(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.commsPlans(auth, portfolio);
  }

  @Post("communication-plans")
  async createCommsPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createCommsPlan(auth, body);
  }

  @Put("communication-plans/:id")
  async updateCommsPlan(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateCommsPlan(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("communication-plans/:id/items")
  @HttpCode(200)
  async createCommsItem(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.createCommsItem(auth, id, body);
  }

  @Get("audit-packages")
  async auditPackages(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.auditPackages(auth, q);
  }

  @Post("audit-packages")
  @HttpCode(200)
  async buildAuditPackage(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.buildAuditPackage(auth, body);
  }

  @Get("audit-packages/:id")
  async auditPackage(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.auditPackage(auth, id);
  }

  @Post("audit-packages/:id/seal")
  @HttpCode(200)
  async sealAuditPackage(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.sealAuditPackage(auth, id, body);
  }

  @Get("gate-evidence")
  async gateEvidence(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.gateEvidence(auth, q);
  }

  @Post("gate-evidence")
  @HttpCode(200)
  async saveGateEvidence(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveGateEvidence(auth, body);
  }

  @Get("controlled-documents")
  async controlledDocuments(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.controlledDocuments(auth, q);
  }

  @Post("controlled-documents")
  @HttpCode(200)
  async createControlledDocument(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createControlledDocument(auth, body);
  }

  @Put("controlled-documents/:id")
  async updateControlledDocument(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateControlledDocument(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Get("roadmap")
  async roadmap(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.roadmap(auth, portfolio);
  }

  @Post("roadmap/items")
  async createRoadmapItem(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createRoadmapItem(auth, body);
  }

  @Put("roadmap/items/:id")
  async updateRoadmapItem(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateRoadmapItem(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("roadmap/scenarios")
  async createRoadmapScenario(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createRoadmapScenario(auth, body);
  }

  @Post("roadmap/scenarios/:id/moves")
  @HttpCode(200)
  async saveRoadmapMove(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveRoadmapMove(auth, id, body);
  }

  @Post("roadmap/scenarios/:id/apply")
  @HttpCode(200)
  async applyRoadmapScenario(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.applyRoadmapScenario(auth, id, body);
  }

  @Get("lessons")
  async lessons(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.lessons(auth, q);
  }

  @Post("lessons")
  async createLesson(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createLesson(auth, body);
  }

  @Put("lessons/:id")
  async updateLesson(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.updateLesson(auth, id, ifMatch, body);
    this.tag(res, r);
    return r;
  }

  @Post("lessons/:id/suggest")
  @HttpCode(200)
  async suggestLesson(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.suggestLesson(auth, id, body);
  }

  @Post("lessons/suggestions/:id/status")
  @HttpCode(200)
  async setLessonSuggestionStatus(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.setLessonSuggestionStatus(auth, id, body);
  }

  @Get("lessons/required")
  async lessonRequired(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.lessonRequired(auth, q);
  }

  @Post("benefits/rollup")
  @HttpCode(200)
  async computeBenefitsRollup(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.computeBenefitsRollup(auth, body);
  }

  @Get("benefits/rollup")
  async benefitsRollup(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.benefitsRollup(auth, q);
  }

  @Post("comments")
  @HttpCode(200)
  async linkComment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.linkComment(auth, body);
  }

  @Get("comments")
  async comments(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.comments(auth, q);
  }

  @Post("portal/grants")
  @HttpCode(200)
  async savePortalGrant(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.savePortalGrant(auth, body);
  }

  @Get("portal/view")
  async portalView(@Auth() auth: AuthContext, @Query("portfolio") portfolio: string | undefined) {
    return this.svc.portalView(auth, portfolio);
  }

  // --- PMO governance (9922) ---
  @Get("governance/settings")
  async governanceSettings() { return this.svc.governanceSettings(); }

  @Put("governance/settings")
  async saveGovernanceSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveGovernanceSettings(auth, body);
  }

  @Get("governance")
  async governance() { return this.svc.governance(); }

  // Compute-only assess doors for the pure PMO rules modules (governance,
  // settings defaults, value control, AI sector, AI scheduling): nothing is
  // written and no approval, payment or award is ever automatic.
  @Post("governance/assess")
  @HttpCode(200)
  async assessGovernanceRules(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessGovernanceRules(auth, body);
  }

  @Post("settings-defaults/assess")
  @HttpCode(200)
  async assessSettingsDefaults(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessSettingsDefaults(auth, body);
  }

  @Post("value-control/assess")
  @HttpCode(200)
  async assessValueControl(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessValueControl(auth, body);
  }

  @Post("ai-sector/assess")
  @HttpCode(200)
  async assessAiSector(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessAiSector(auth, body);
  }

  @Post("ai-scheduling/assess")
  @HttpCode(200)
  async assessAiScheduling(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assessAiScheduling(auth, body);
  }

  @Post("governance/:kind")
  @HttpCode(200)
  async saveGovernance(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() body: unknown) {
    return this.svc.saveGovernance(auth, kind, body);
  }

  @Get("governance/delegation-check")
  async delegationCheck(@Query() q: Record<string, unknown>) { return this.svc.delegationCheck(q); }

  @Get("governance/tolerance-check")
  async toleranceCheck(@Query() q: Record<string, unknown>) { return this.svc.toleranceCheck(q); }

}
