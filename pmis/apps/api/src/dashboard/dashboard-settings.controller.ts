import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { DashboardSettingsService } from "./dashboard-settings.service";

/** The global dashboard settings (contract tag `settings`, 0.15.24, F20). */
@Controller("settings")
export class DashboardSettingsController {
  constructor(private readonly svc: DashboardSettingsService) {}

  @Get("dashboard")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.get(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard")
  async put(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/milestone-weight-suggestion")
  async getMilestoneWeightSuggestion(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.getMilestoneWeightSuggestion(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard/milestone-weight-suggestion")
  async putMilestoneWeightSuggestion(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putMilestoneWeightSuggestion(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/health-bands")
  async getBands(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.getHealthBands(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard/health-bands")
  async putBands(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putHealthBands(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/portfolio-exceptions")
  async getExceptions(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.getPortfolioExceptions(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard/portfolio-exceptions")
  async putExceptions(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putPortfolioExceptions(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
