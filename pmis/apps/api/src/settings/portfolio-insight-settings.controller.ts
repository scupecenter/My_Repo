import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PortfolioInsightService } from "../portfolio-insight/portfolio-insight.service";

/**
 * The portfolio insight pack (0.15.10947, migration 10947): its settings switch and the six insight
 * reads plus the one save door, over the database functions of the pack. Off by default; while off
 * the data doors answer 404 `not_found` from the database gate.
 */
@Controller()
export class PortfolioInsightSettingsController {
  constructor(private readonly svc: PortfolioInsightService) {}

  @Get("settings/dashboard/portfolio-insight")
  async getSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/dashboard/portfolio-insight")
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

}
