import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { DailyPlanCopyService } from "./daily-plan-copy.service";

/** ENG-4 (contract 0.15.1473): the Settings option that allows copying the previous working day's plan. */
@Controller("settings/daily-plan/copy-previous")
export class DailyPlanCopyController {
  constructor(private readonly svc: DailyPlanCopyService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
