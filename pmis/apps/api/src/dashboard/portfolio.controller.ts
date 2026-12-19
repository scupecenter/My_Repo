import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "./versioned-setting.controller";
import { PortfolioService } from "./portfolio.service";

/** The portfolio rollup and its on/off switch (N-133, contract 0.15.2003); the portfolio layer above the project (P-03, contract 0.15.9343). */
@Controller()
export class PortfolioController extends EtagController<PortfolioService> {
  constructor(svc: PortfolioService) {
    super(svc);
  }

  /** GET /portfolio/rollup: the figures of every project, region and standout site of the caller's dashboard regions. */
  @Get("portfolio/rollup")
  async rollup(@Query("ref_date") refDate?: string,
    @Query("definition_version") definitionVersion?: string) {
    return this.svc.rollup(refDate,
      definitionVersion === undefined ? undefined : Number(definitionVersion));
  }

  /** GET /project-portfolios/rollup: the same figures rolled one layer up, per portfolio (P-03, contract 0.15.9343). */
  @Get("project-portfolios/rollup")
  async portfoliosRollup(@Query("ref_date") refDate?: string,
    @Query("definition_version") definitionVersion?: string) {
    return this.svc.portfoliosRollup(refDate,
      definitionVersion === undefined ? undefined : Number(definitionVersion));
  }

  /** GET /project-portfolios: every portfolio with the codes of its projects (P-03, contract 0.15.9343). */
  @Get("project-portfolios")
  async listPortfolios() {
    return this.svc.listPortfolios();
  }

  /** POST /project-portfolios: make a portfolio (P-03, contract 0.15.9343). */
  @Post("project-portfolios")
  @HttpCode(200)
  async createPortfolio(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.createPortfolio(auth, body);
  }

  /** POST /project-portfolios/assign: put a project in a portfolio, or take it out (P-03, contract 0.15.9343). */
  @Post("project-portfolios/assign")
  @HttpCode(200)
  async assignProject(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assignProject(auth, body);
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
