import { Body, Controller, Delete, Get, HttpCode, Post, Query } from "@nestjs/common";
import { ErpSyncService } from "./erp-sync.service";

/** The ERP sync (contract tag `settings`, 0.15.12316, FT-34). Off by default; the doors need admin.settings. */
@Controller("integrations/erp")
export class ErpSyncController {
  constructor(private readonly svc: ErpSyncService) {}

  @Get("status")
  status() {
    return this.svc.getStatus();
  }

  @Get("items")
  items() {
    return this.svc.listItems();
  }

  @Get("entities")
  entities() {
    return this.svc.listEntities();
  }

  @Get("records")
  records(@Query("entity") entity?: string) {
    return this.svc.listRecords(entity);
  }

  @Post("test")
  @HttpCode(200)
  test() {
    return this.svc.testConnection();
  }

  @Post("run")
  @HttpCode(200)
  run(@Body() body: unknown) {
    return this.svc.runNow(body);
  }

  @Delete("connection")
  @HttpCode(200)
  deleteConnection(@Body() body: unknown) {
    return this.svc.deleteConnection(body);
  }
}
