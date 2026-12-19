import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoPredictiveService } from "./pmo-predictive.service";
@Controller()
export class PmoPredictiveController {
  constructor(private readonly svc: PmoPredictiveService) {}
  @Get("settings/pmo-predictive") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/pmo-predictive") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b) as { version: number }; res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Get("pmo/risks/predictive") predictive(@Auth() a: AuthContext) { return this.svc.predictive(a); }
  @Get("pmo/control-tower") tower(@Auth() a: AuthContext) { return this.svc.tower(a); }
  @Post("pmo/control-tower") @HttpCode(201) save(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveException(a, b); }
  @Post("pmo/control-tower/:id/:action") @HttpCode(200) act(@Auth() a: AuthContext, @Param("id") id: string, @Param("action") action: string, @Body() b: unknown) {
    return this.svc.actException(a, id, action, b); }
}
