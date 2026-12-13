import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { PmoFoundationService } from "./pmo-foundation.service";

/** The PMO settings document (contract 0.15.9643): one versioned document over the pmo.* settings sections. */
@Controller("settings")
export class PmoSettingsController {
  constructor(private readonly svc: PmoFoundationService) {}

  @Get("pmo")
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("pmo")
  async put(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
