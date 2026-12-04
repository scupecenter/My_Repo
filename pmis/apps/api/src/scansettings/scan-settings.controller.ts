import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { ScanSettingsService } from "./scan-settings.service";

/** Item 3 (0.15.1485): global Scan everywhere. A draft: off by default. */
@Controller()
export class ScanSettingsController {
  constructor(private readonly svc: ScanSettingsService) {}

  @Get("scan-settings")
  view() {
    return this.svc.publicView();
  }

  @Get("settings/scan-everywhere")
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/scan-everywhere")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
