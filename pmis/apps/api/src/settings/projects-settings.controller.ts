import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "../platform/versioned-setting.controller";
import { ProjectsService } from "../dashboard/projects.service";

/** Multi Project picker, switcher and settings (contract 0.15.7226). */
@Controller()
export class ProjectsSettingsController extends EtagController<ProjectsService> {
  constructor(svc: ProjectsService) {
    super(svc);
  }

  @Get("settings/multi-project")
  async getSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.getSettings(auth) as unknown as Promise<{ version: number }>);
  }

  @Put("settings/multi-project")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.putSettings(auth, ifMatch, body) as unknown as Promise<{ version: number }>);
  }
}
