import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PortfolioService } from "./portfolio.service";

/** The portfolio rollup and its on/off switch (N-133, contract 0.15.2003). */
@Controller()
export class PortfolioController {
  constructor(private readonly svc: PortfolioService) {}

  /** GET /portfolio/rollup: the figures of every project, region and standout site of the caller's dashboard regions. */
  @Get("portfolio/rollup")
  async rollup(@Auth() auth: AuthContext) {
    return this.svc.rollup(auth);
  }

  @Get("settings/dashboard/portfolio")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.get(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/dashboard/portfolio")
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
}
