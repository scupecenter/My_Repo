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


  // FEAT-09 coverage obligations and regulator reporting (optional, Settings)
  @Get("coverage/progress")
  coverageProgress() { return this.svc.coverageProgress(); }
  @Post("coverage/areas") @HttpCode(200)
  coverageAreaSave(@Body() body: unknown) { return this.svc.coverageAreaSave(body); }
  @Post("coverage/obligations") @HttpCode(200)
  coverageObligationSave(@Body() body: unknown) { return this.svc.coverageObligationSave(body); }
  @Post("coverage/measurements") @HttpCode(200)
  coverageMeasurementSave(@Body() body: unknown) { return this.svc.coverageMeasurementSave(body); }
  @Post("regulatory/returns/generate") @HttpCode(200)
  regulatorReturnGenerate(@Body() body: unknown) { return this.svc.regulatorReturnGenerate(body); }
  @Post("regulatory/returns/:id/approve") @HttpCode(200)
  regulatorReturnApprove(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.regulatorReturnTransition(id, 'approve', body);
  }
  @Post("regulatory/returns/:id/submit") @HttpCode(200)
  regulatorReturnSubmit(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.regulatorReturnTransition(id, 'submit', body);
  }
}
