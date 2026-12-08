import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { ProjectsService } from "./projects.service";

/** Multi Project picker, switcher and settings (contract 0.15.7226). */
@Controller()
export class ProjectsController {
  constructor(private readonly svc: ProjectsService) {}

  @Get("projects")
  async directory() {
    return this.svc.directory();
  }

  @Put("projects/default")
  async setDefault(@Body() body: unknown) {
    return this.svc.setDefault(body);
  }

  @Get("settings/multi-project")
  async getSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(auth);
    res.setHeader("ETag", etagHeader((r as unknown as { version: number }).version));
    return r;
  }

  @Put("settings/multi-project")
  async putSettings(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader((r as unknown as { version: number }).version));
    return r;
  }
}
