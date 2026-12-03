import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { WarrantyDefaultMonthsService } from "./warranty-default-months.service";

/** The default warranty months by contractor and scope (contract tag `settings`, 0.15.1366, GR-4). */
@Controller()
export class WarrantyDefaultMonthsController {
  constructor(private readonly svc: WarrantyDefaultMonthsService) {}

  @Get("settings/warranty-default-months")
  async get(
    @Auth() auth: AuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.get(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/warranty-default-months")
  async put(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("warranty-dlp/default-months")
  lookup(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.lookup(auth, query);
  }
}
