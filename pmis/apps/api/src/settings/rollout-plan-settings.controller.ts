import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { RolloutPlanService } from "../rollout-plan/rollout-plan.service";

/** ISDP-01 Rollout Plan / One Plan (9799): import, preview Diff, governed approval, apply. */
@Controller()
export class RolloutPlanSettingsController {
  constructor(private readonly svc: RolloutPlanService) {}
  @Get("settings/rollout-plan") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/rollout-plan") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b) as { version: number }; res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Post("settings/rollout-plan/overrides") @HttpCode(200) saveOverride(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.saveOverride(a, b); }
}
