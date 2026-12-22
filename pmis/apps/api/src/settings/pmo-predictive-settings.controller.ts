import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoPredictiveService } from "../pmo-predictive/pmo-predictive.service";

@Controller()
export class PmoPredictiveSettingsController {
  constructor(private readonly svc: PmoPredictiveService) {}
  @Get("settings/pmo-predictive") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/pmo-predictive") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b) as { version: number }; res.setHeader("ETag", etagHeader(r.version)); return r; }
}
