import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "../platform/versioned-setting.controller";
import { WarrantyDefaultMonthsService } from "../dashboard/warranty-default-months.service";

/** The default warranty months by contractor and scope (contract tag `settings`, 0.15.1366, GR-4). */
@Controller()
export class WarrantyDefaultMonthsSettingsController extends EtagController<WarrantyDefaultMonthsService> {
  constructor(svc: WarrantyDefaultMonthsService) {
    super(svc);
  }

  @Get("settings/warranty-default-months")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withEtag(res, this.svc.get(auth));
  }

  @Put("settings/warranty-default-months")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.put(auth, ifMatch, body));
  }

}
