import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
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
  // Resource doors (no verb segment): creating a return generates it from
  // live progress; updating its status approves (second person) or submits.
  @Post("regulatory/returns") @HttpCode(200)
  regulatorReturnCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.regulatorReturnCreate(auth, body);
  }
  @Patch("regulatory/returns/:id") @HttpCode(200)
  regulatorReturnUpdate(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.regulatorReturnUpdate(auth, id, body);
  }
}
