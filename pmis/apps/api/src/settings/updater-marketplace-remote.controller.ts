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
  testFeed(@Body() body: never) { return this.svc.testFeed(body ?? {}); }

  @Post("updater/feed/check")
  check(@Body() body: never) { return this.svc.checkUpdate(body ?? {}); }

  @Post("updater/feed/apply")
  apply(@Body() body: never) { return this.svc.applyUpdate(body ?? {}); }

  @Get("updater/support-link")
  supportLink() { return this.svc.supportLink(); }

  @Post("updater/wipe")
  wipe(@Body() body: { key?: string; reason?: string }) { return this.svc.wipe(String(body?.key ?? "updater.feed"), String(body?.reason ?? "")); }
}
