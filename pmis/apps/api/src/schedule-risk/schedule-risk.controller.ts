import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import { ScheduleRiskService } from "./schedule-risk.service";

/** Monte Carlo schedule risk of a site (contract tag `insights`, 0.15.8601). The session guard is global; the database applies the caller's regions. */
@Controller()
export class ScheduleRiskController {
  constructor(private readonly svc: ScheduleRiskService) {}

  @Get("sites/:siteId/schedule-risk")
  @Header("Cache-Control", "no-store")
  get(@Param("siteId") siteId: string, @Query() q: Record<string, unknown>) {
    return this.svc.get(siteId, q);
  }
}
