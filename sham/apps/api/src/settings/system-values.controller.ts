import { Body, Controller, Get, Headers, Param, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { SystemValuesService } from "./system-values.service";

/** Settings > System values: numbers the database reads from the settings table, one group per screen card (contract tag `settings`, 0.15.2785). */
@Controller()
export class SystemValuesController {
  constructor(private readonly svc: SystemValuesService) {}

  @Get("settings/system-values/:group")
  async get(@Param("group") group: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(group);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/system-values/:group")
  async put(
    @Param("group") group: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.put(group, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
