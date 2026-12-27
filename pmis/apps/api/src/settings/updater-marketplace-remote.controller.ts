import { Body, Controller, Get, Post, Put } from "@nestjs/common";
import { UpdaterMarketplaceRemoteService } from "./updater-marketplace-remote.service";

/** Packages 34/41 doors under the existing settings surface. */
@Controller("settings")
export class UpdaterMarketplaceRemoteController {
  constructor(private readonly svc: UpdaterMarketplaceRemoteService) {}

  @Get("updater/config")
  config() { return this.svc.config(); }

  @Put("updater/config")
  saveConfig(@Body() body: never) { return this.svc.saveConfig(body); }

  @Post("updater/feed/test")
  testFeed() { return this.svc.testFeed(); }

  @Post("updater/feed/check")
  check(@Body() body: never) { return this.svc.checkUpdate(body); }

  @Get("updater/mobile-summary")
  mobileSummary() { return this.svc.mobileSummary(); }

  @Get("updater/report-center")
  reportCenter() { return this.svc.reportCenter(); }

  @Post("updater/wipe")
  wipe(@Body() body: { key?: string; reason?: string }) { return this.svc.wipe(String(body?.key ?? "updater.feed"), String(body?.reason ?? "")); }
}
