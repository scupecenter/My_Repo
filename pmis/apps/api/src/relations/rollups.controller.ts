import { BadRequestException, Body, Controller, Get, Headers, Param, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { RollupsService, rollupCode } from "./rollups.service";

/** 0.15.1764 (LH-7): the stored roll-up definitions (Settings > Registers > Roll-ups). */
@Controller()
export class RollupsController {
  constructor(private readonly svc: RollupsService) {}

  @Get("settings/rollups")
  list() {
    return this.svc.list();
  }

  @Put("settings/rollups/:code")
  async put(
    @Param("code") code: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!rollupCode(code)) throw new BadRequestException("code");
    const r = await this.svc.save(code, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
