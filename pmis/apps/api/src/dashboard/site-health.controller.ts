import { Controller, Get, Param, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import type { Query as QueryParams } from "../common/query";
import { SiteHealthService } from "./site-health.service";

/**
 * C5-10 (v2): health badge intelligence — the trend, the history and the
 * region trends behind the health badge. The numbers come from the dashboard
 * rollup's own health computation (M5-6); these routes only add the daily
 * snapshot and the move against the previous day.
 */
@Controller("dashboard")
export class SiteHealthController {
  constructor(private readonly svc: SiteHealthService) {}

  @Get("site-health/:site_id/trend")
  async siteTrend(@Auth() auth: AuthContext, @Param("site_id") siteId: string) {
    return this.svc.siteTrend(auth, siteId);
  }

  @Get("site-health/:site_id/history")
  async siteHistory(
    @Auth() auth: AuthContext,
    @Param("site_id") siteId: string,
    @Query() q: QueryParams,
  ) {
    return this.svc.siteHistory(auth, siteId, q);
  }

  @Get("site-health/regions-trend")
  async regionTrends(@Auth() auth: AuthContext, @Query() q: QueryParams) {
    return this.svc.regionTrends(auth, q);
  }

  @Get("project-health/trend")
  async projectTrend(@Auth() auth: AuthContext) {
    return this.svc.projectTrend(auth);
  }

  @Get("project-health/history")
  async projectHistory(@Auth() auth: AuthContext, @Query() q: QueryParams) {
    return this.svc.projectHistory(auth, q);
  }
}
