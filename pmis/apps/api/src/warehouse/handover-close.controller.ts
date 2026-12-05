import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { oneParam, type Query as Q } from "../common/query";
import { HandoverCloseService } from "./handover-close.service";

/** G-16 (contract tags `settings` and `warehouse`, 0.15.8064): warehouse stock follows the site handover. */
@Controller()
export class HandoverCloseController {
  constructor(private readonly svc: HandoverCloseService) {}

  @Get("settings/warehouse-handover-close")
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getState(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/warehouse-handover-close")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("warehouse/handover-close")
  closing(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.closing(auth, oneParam(q, "site_id"));
  }
}
