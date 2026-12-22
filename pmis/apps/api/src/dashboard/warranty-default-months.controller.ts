import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "../settings/versioned-setting.controller";
import { WarrantyDefaultMonthsService } from "./warranty-default-months.service";

/** The default warranty months by contractor and scope (contract tag `settings`, 0.15.1366, GR-4). */
@Controller()
export class WarrantyDefaultMonthsController extends EtagController<WarrantyDefaultMonthsService> {
  constructor(svc: WarrantyDefaultMonthsService) {
    super(svc);
  }

  @Get("warranty-dlp/default-months")
  lookup(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.lookup(auth, query);
  }
}
