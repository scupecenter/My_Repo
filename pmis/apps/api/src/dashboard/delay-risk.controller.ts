import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { DelayRiskService } from "./delay-risk.service";

/** The predictive delay risk (contract tags `settings` and `dashboard`, 0.15.1700, N-137). */
@Controller()
export class DelayRiskController {
  constructor(private readonly svc: DelayRiskService) {}

  @Get("settings/dashboard/delay-risk")
  async getSettings(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.getSettings(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/dashboard/delay-risk")
  async putSettings(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/delay-risk")
  list(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.list(auth, query);
  }
}
