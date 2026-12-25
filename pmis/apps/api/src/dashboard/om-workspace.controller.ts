import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { OmWorkspaceLifecycleService } from "./om-workspace.service";

/** The O&M workspace inside the Dashboard engine (contract tag `dashboard`, 0.15.999746). */
@Controller()
export class OmWorkspaceLifecycleController {
  constructor(private readonly svc: OmWorkspaceLifecycleService) {}

  @Get("dashboard/om-workspace")
  workspace(@Auth() auth: AuthContext) {
    return this.svc.workspace(auth);
  }

  @Post("dashboard/om-workspace/sites/:site_id/lifecycle")
  transition(
    @Auth() auth: AuthContext,
    @Param("site_id") siteId: string,
    @Body() body: unknown,
  ) {
    return this.svc.transition(auth, siteId, body);
  }
}
