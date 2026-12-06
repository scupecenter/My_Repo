import { Body, Controller, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { TablePrefsService } from "./table-prefs.service";

/** The caller's own table preferences (contract tag `me`, 0.15.1401). */
@Controller("me")
export class TablePrefsController {
  constructor(private readonly svc: TablePrefsService) {}

  @Get("table-prefs")
  list() {
    return this.svc.list();
  }

  @Post("table-prefs/import")
  @HttpCode(200)
  importPrefs(@Body() body: unknown) {
    return this.svc.importPrefs(body);
  }

  @Put("table-prefs/:screen")
  save(@Param("screen") screen: string, @Body() body: unknown) {
    return this.svc.save(screen, body);
  }
}
