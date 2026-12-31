import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { RolloutPlanService } from "./rollout-plan.service";

/** ISDP-01 Rollout Plan / One Plan (9799): import, preview Diff, governed approval, apply. */
@Controller()
export class RolloutPlanController {
  constructor(private readonly svc: RolloutPlanService) {}
  @Get("pmo/rollout-plans") list(@Auth() a: AuthContext, @Query("project_id") p?: string) { return this.svc.listPlans(a, p); }
  @Post("pmo/rollout-plans/import") @HttpCode(201) importPlan(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.importPlan(a, b); }
  @Post("pmo/rollout-plans/ai-draft") @HttpCode(201) aiDraft(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.aiDraft(a, b); }
  @Get("pmo/rollout-plans/metrics") metrics(@Auth() a: AuthContext, @Query("project_id") p?: string) {
    return this.svc.metrics(a, p); }
  @Get("pmo/rollout-plans/:id") get(@Auth() a: AuthContext, @Param("id") id: string) { return this.svc.getPlan(a, id); }
  @Post("pmo/rollout-plans/:id/preview") @HttpCode(200) preview(@Auth() a: AuthContext, @Param("id") id: string) {
    return this.svc.preview(a, id); }
  @Post("pmo/rollout-plans/:id/decide") @HttpCode(200) decide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) {
    return this.svc.decide(a, id, b); }
  @Post("pmo/rollout-plans/:id/apply") @HttpCode(200) apply(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) {
    return this.svc.apply(a, id, b); }
  // FEAT-24 schedule exchange and quality
  @Get("pmo/schedule-exchange/dashboard") scheduleDashboard(@Auth() a: AuthContext) {
    return this.svc.scheduleDashboard(a); }
  @Post("pmo/schedule-exchange/preview") @HttpCode(200) schedulePreview(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.schedulePreview(a, b); }
  @Post("pmo/schedule-exchange/export") @HttpCode(200) scheduleExport(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.scheduleExport(a, b); }
  @Post("pmo/schedule-exchange/compare") @HttpCode(200) scheduleCompare(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.scheduleCompare(a, b); }
  @Post("pmo/schedule-exchange/:id/decide") @HttpCode(200) scheduleDecide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) {
    return this.svc.scheduleDecide(a, id, b); }
}
