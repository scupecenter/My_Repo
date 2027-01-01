import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SiteHealthService } from "./site-health.service";

/** Dashboard site health (contract tag `dashboard`): the list colour is the thresholds store (0.15.9999); the detail factors and weights are the score reading (0.15.0884, migration 0884). */
@Controller()
export class SiteHealthController {
  constructor(private readonly svc: SiteHealthService) {}

  // One handler for the collection and the item (same resource, same
  // dashboard.view permission): no site_id lists, a site_id details.
  @Get(["dashboard/site-health", "dashboard/site-health/:site_id"])
  siteHealth(@Auth() auth: AuthContext, @Param("site_id") siteId: string | undefined,
    @Query() q: unknown) {
    return siteId === undefined ? this.svc.list(auth, q) : this.svc.detail(auth, siteId);
  }


  // FEAT-09 coverage obligations and regulator reporting (optional, Settings;
  // V14-02: regulatory view/edit/approve held for all regions). One unified
  // kind door, the pattern governance/:kind and portfolio/insight/:kind
  // already use: kind is progress | areas | obligations | measurements |
  // returns. A returns body with period_label creates (generates) the
  // return; a returns body with id + status approves (second person) or
  // submits it. Each kind keeps its own permission in the service.
  @Post("coverage/:kind") @HttpCode(200)
  coverage(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() body: unknown) {
    return this.svc.coverage(auth, kind, body);
  }
}
