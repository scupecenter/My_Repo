import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "../platform/versioned-setting.controller";
import { PortfolioService } from "../dashboard/portfolio.service";

/** The portfolio rollup and its on/off switch (N-133, contract 0.15.2003); the portfolio layer above the project (P-03, contract 0.15.9343). */
@Controller()
export class PortfolioSettingsController extends EtagController<PortfolioService> {
  constructor(svc: PortfolioService) {
    super(svc);
  }

  @Get("settings/dashboard/portfolio")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withEtag(res, this.svc.get(auth));
  }

  @Put("settings/dashboard/portfolio")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.put(auth, ifMatch, body));
  }
}
