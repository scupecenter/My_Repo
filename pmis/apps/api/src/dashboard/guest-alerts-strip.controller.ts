import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { GuestAlertsStripService } from "./guest-alerts-strip.service";

/** The alerts strip on the client read-only portal (contract 0.15.1377): the Settings option and the client-scoped read. */
@Controller()
export class GuestAlertsStripController {
  constructor(private readonly svc: GuestAlertsStripService) {}

  @Get("settings/guest-access/alerts-strip")
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/guest-access/alerts-strip")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("dashboard/client-alerts-strip")
  client() {
    return this.svc.client();
  }
}
