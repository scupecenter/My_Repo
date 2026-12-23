import { Body, Controller, Get, Put } from "@nestjs/common";
import { EtagController } from "../settings/versioned-setting.controller";
import { ProjectsService } from "./projects.service";

/** Multi Project picker, switcher and settings (contract 0.15.7226). */
@Controller()
export class ProjectsController extends EtagController<ProjectsService> {
  constructor(svc: ProjectsService) {
    super(svc);
  }

  @Get("projects")
  async directory() {
    return this.svc.directory();
  }

  @Put("projects/default")
  async setDefault(@Body() body: unknown) {
    return this.svc.setDefault(body);
  }

}
