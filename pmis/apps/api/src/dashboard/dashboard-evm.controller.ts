import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { DashboardEvmDto, DashboardEvmService } from "./dashboard-evm.service";

/** Contract `settings` (0.15.3180, migration 3180): GET and PUT /settings/dashboard-evm. */
@Controller("settings/dashboard-evm")
export class DashboardEvmController {
  constructor(private readonly svc: DashboardEvmService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<DashboardEvmDto> {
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
  ): Promise<DashboardEvmDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
