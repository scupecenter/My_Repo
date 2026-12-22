import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { MapsGoogleService } from "../maps/maps-google.service";

/** Google Maps as a settings option (contract 0.15.9635, migration 9635). The session guard is global; the database checks the rights. The key never appears in any response here. */
@Controller()
export class MapsGoogleSettingsController {
  constructor(private readonly svc: MapsGoogleService) {}

  @Get("settings/map-google-key")
  async key(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.keyJson(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/map-google-key")
  async saveKey(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveKey(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
