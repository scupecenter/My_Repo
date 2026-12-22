import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoGovernanceService } from "../pmo-governance/pmo-governance.service";

@Controller()
export class PmoGovernanceSettingsController {
  constructor(private readonly svc: PmoGovernanceService) {}
  @Get("settings/pmo-governance") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/pmo-governance") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b) as { version: number }; res.setHeader("ETag", etagHeader(r.version)); return r; }
}
