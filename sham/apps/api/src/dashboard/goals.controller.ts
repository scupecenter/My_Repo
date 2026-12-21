import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "./versioned-setting.controller";
import { GoalsService } from "./goals.service";

/** Goals with automatic progress (contract tag `settings`, 0.15.160). */
@Controller()
export class GoalsController extends EtagController<GoalsService> {
  constructor(svc: GoalsService) {
    super(svc);
  }

  @Get("settings/goals")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withEtag(res, this.svc.get(auth));
  }

  @Put("settings/goals")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.put(auth, ifMatch, body));
  }

  @Get("goals/progress")
  progress(@Auth() auth: AuthContext) {
    return this.svc.progress(auth);
  }
}
