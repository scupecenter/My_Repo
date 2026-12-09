import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { DashboardRslToleranceDto, DashboardRslToleranceService } from "./dashboard-rsl-tolerance.service";

/** Contract `settings` (0.15.9526, migration 9526): GET and PUT /settings/dashboard-rsl-tolerance. */
@Controller("settings/dashboard-rsl-tolerance")
export class DashboardRslToleranceController {
  constructor(private readonly svc: DashboardRslToleranceService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<DashboardRslToleranceDto> {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put()
  async set(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DashboardRslToleranceDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
