import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ProgramsDashboardService } from "./programs-dashboard.service";

/**
 * Programs part 2: program dashboard rollup, leadership portfolio view,
 * steering escalation with scope_type='program', and project unlink.
 * Consumes the part 1 core (#4487, pmo_programmes); no parallel dashboard,
 * committee or system.
 */
@Controller("programs")
export class ProgramsDashboardController {
  constructor(private readonly svc: ProgramsDashboardService) {}

  @Get("portfolio")
  portfolio(@Auth() a: AuthContext) { return this.svc.portfolioView(a); }

  @Get(":id/dashboard")
  dashboard(@Auth() a: AuthContext, @Param("id") id: string) {
    return this.svc.dashboard(a, id);
  }

  @Get(":id/platform-scope")
  platformScope(@Auth() a: AuthContext, @Param("id") id: string) {
    return this.svc.platformScope(a, id);
  }

  @Post(":id/escalations") @HttpCode(201)
  escalate(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) {
    return this.svc.escalate(a, id, b);
  }

  @Post(":id/projects/:projectId/unlink") @HttpCode(200)
  unlink(@Auth() a: AuthContext, @Param("id") id: string,
    @Param("projectId") projectId: string, @Body() b: unknown) {
    return this.svc.unlink(a, id, projectId, b);
  }
}
