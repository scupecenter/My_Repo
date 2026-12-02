import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { oneParam, type Query as Q } from "../common/query";
import { WarrantyPacService } from "./warranty-pac.service";

/** G-13 (contract tag `settings`, 0.15.3610): the warranty counter starts on the PAC date. */
@Controller()
export class WarrantyPacController {
  constructor(private readonly svc: WarrantyPacService) {}

  @Get("settings/warranty-pac-auto")
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getState(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/warranty-pac-auto")
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("warranty-dlp/pac-counters")
  counters(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.counters(auth, oneParam(q, "site_id"));
  }
}
