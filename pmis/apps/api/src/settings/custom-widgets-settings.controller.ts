import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { CustomWidgetsService } from "../dashboard/custom-widgets.service";

/** Custom metric widgets of the dashboard (contract tag `dashboard`, 0.15.594). */
@Controller()
export class CustomWidgetsSettingsController {
  constructor(private readonly svc: CustomWidgetsService) {}

  @Get("settings/dashboard/custom-widgets")
  async list(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.list(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/dashboard/custom-widgets")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
