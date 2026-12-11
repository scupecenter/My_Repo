import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { oneParam, type Query as Q } from "../common/query";
import { LockManagementService } from "./lock-management.service";

/** Contract tag `locks`: lock management — bulk lock/unlock, statistics, stale review, export (migration 10442). */
@Controller("lock-management")
export class LockManagementController {
  constructor(private readonly management: LockManagementService) {}

  @Get("settings")
  settings() {
    return this.management.settings();
  }

  @Put("settings")
  saveSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    return this.management.saveSettings(auth, ifMatch, body);
  }

  @Get("stats")
  stats() {
    return this.management.stats();
  }

  @Get("stale")
  stale(@Query() q: Q) {
    return this.management.stale(oneParam(q, "days"));
  }

  @Get("export")
  exportList(@Query() q: Q) {
    return this.management.exportList(oneParam(q, "format"));
  }

  @Post("bulk-lock")
  @HttpCode(200)
  bulkLock(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.management.bulkSet(auth, body, true);
  }

  @Post("bulk-unlock")
  @HttpCode(200)
  bulkUnlock(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.management.bulkSet(auth, body, false);
  }
}
