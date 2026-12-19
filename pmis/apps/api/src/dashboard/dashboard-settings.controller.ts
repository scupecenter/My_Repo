import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { DashboardSettingsService } from "./dashboard-settings.service";
import { EtagController } from "./versioned-setting.controller";

/** The global dashboard settings (contract tag `settings`, 0.15.24, F20). */
@Controller("settings")
export class DashboardSettingsController extends EtagController<DashboardSettingsService> {
  constructor(svc: DashboardSettingsService) {
    super(svc);
  }

  @Get("dashboard")
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.get(auth));
  }

  @Put("dashboard")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.put(auth, ifMatch, body));
  }

  @Get("dashboard/milestone-weight-suggestion")
  async getMilestoneWeightSuggestion(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.getMilestoneWeightSuggestion(auth));
  }

  @Put("dashboard/milestone-weight-suggestion")
  async putMilestoneWeightSuggestion(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.putMilestoneWeightSuggestion(auth, ifMatch, body));
  }

  @Get("dashboard/health-bands")
  async getBands(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.getHealthBands(auth));
  }

  @Put("dashboard/health-bands")
  async putBands(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.putHealthBands(auth, ifMatch, body));
  }

  @Get("dashboard/portfolio-exceptions")
  async getExceptions(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.getPortfolioExceptions(auth));
  }

  @Put("dashboard/portfolio-exceptions")
  async putExceptions(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.putPortfolioExceptions(auth, ifMatch, body));
  }

  @Get("dashboard/index-texts")
  async getIndexTexts(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getIndexTexts(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard/index-texts")
  async putIndexTexts(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putIndexTexts(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/index-texts")
  async getIndexTexts(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getIndexTexts(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("dashboard/index-texts")
  async putIndexTexts(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putIndexTexts(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
