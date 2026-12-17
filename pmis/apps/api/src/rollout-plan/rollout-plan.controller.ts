import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { RolloutPlanService } from "./rollout-plan.service";

/** ISDP-01 Rollout Plan / One Plan (9799): import, preview Diff, governed approval, apply. */
@Controller()
export class RolloutPlanController {
  constructor(private readonly svc: RolloutPlanService) {}
  @Get("settings/rollout-plan") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/rollout-plan") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b) as { version: number }; res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Post("settings/rollout-plan/overrides") @HttpCode(200) saveOverride(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.saveOverride(a, b); }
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
}
