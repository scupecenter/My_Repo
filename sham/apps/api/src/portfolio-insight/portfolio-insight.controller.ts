import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PortfolioInsightService } from "./portfolio-insight.service";

/**
 * The portfolio insight pack (0.15.10947, migration 10947): its settings switch and the six insight
 * reads plus the one save door, over the database functions of the pack. Off by default; while off
 * the data doors answer 404 `not_found` from the database gate.
 */
@Controller()
export class PortfolioInsightController {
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

  @Get("portfolio/insight")
  overview(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Get("portfolio/insight/stakeholder-engagement")
  stakeholderEngagement(@Auth() auth: AuthContext) {
    return this.svc.stakeholderEngagement(auth);
  }

  @Get("portfolio/insight/benchmark")
  benchmark(@Auth() auth: AuthContext, @Query("metric") metric?: string, @Query("period") period?: string) {
    return this.svc.benchmark(auth, metric, period);
  }

  @Get("portfolio/insight/capability-map")
  capabilityMap(@Auth() auth: AuthContext) {
    return this.svc.capabilityMap(auth);
  }

  @Get("portfolio/insight/contractor-360")
  contractor360(@Auth() auth: AuthContext) {
    return this.svc.contractor360(auth);
  }

  @Get("portfolio/insight/coverage-layer")
  coverageLayer(@Auth() auth: AuthContext) {
    return this.svc.coverageLayer(auth);
  }

  @Get("portfolio/insight/lessons")
  lessons(@Auth() auth: AuthContext, @Query("project") project?: string, @Query("category") category?: string) {
    return this.svc.lessons(auth, project, category);
  }

  @Post("portfolio/insight/assess")
  @HttpCode(200)
  assess(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assess(auth, body);
  }

  @Post("portfolio/insight/:kind")
  save(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() body: unknown) {
    return this.svc.save(auth, kind, body);
  }
}
