import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SiteHealthService } from "./site-health.service";

/** Dashboard site health (contract tag `dashboard`): the list colour is the thresholds store (0.15.9999); the detail factors and weights are the score reading (0.15.0884, migration 0884). */
@Controller()
export class SiteHealthController {
  constructor(private readonly svc: SiteHealthService) {}

  @Get("dashboard/site-health")
  list(@Auth() auth: AuthContext, @Query() q: unknown) {
    return this.svc.list(auth, q);
  }

  @Get("dashboard/site-health/:site_id")
  detail(@Auth() auth: AuthContext, @Param("site_id") siteId: string) {
    return this.svc.detail(auth, siteId);
  }


  // FEAT-09 coverage obligations and regulator reporting (optional, Settings;
  // V14-02: regulatory view/edit/approve held for all regions)
  @Get("coverage/progress")
  coverageProgress(@Auth() auth: AuthContext) { return this.svc.coverageProgress(auth); }
  @Post("coverage/areas") @HttpCode(200)
  coverageAreaSave(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.coverageAreaSave(auth, body);
  }
  @Post("coverage/obligations") @HttpCode(200)
  coverageObligationSave(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.coverageObligationSave(auth, body);
  }
  @Post("coverage/measurements") @HttpCode(200)
  coverageMeasurementSave(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.coverageMeasurementSave(auth, body);
  }
  @Post("regulatory/returns/generate") @HttpCode(200)
  regulatorReturnGenerate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.regulatorReturnGenerate(auth, body);
  }
  @Post("regulatory/returns/:id/approve") @HttpCode(200)
  regulatorReturnApprove(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.regulatorReturnTransition(auth, id, 'approve', body);
  }
  @Post("regulatory/returns/:id/submit") @HttpCode(200)
  regulatorReturnSubmit(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.regulatorReturnTransition(auth, id, 'submit', body);
  }
}
