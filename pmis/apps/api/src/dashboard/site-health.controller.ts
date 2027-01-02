import { Controller, Get, Param, Query } from "@nestjs/common";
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

}
