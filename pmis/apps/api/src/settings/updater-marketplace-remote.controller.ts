import { Body, Controller, Post } from "@nestjs/common";
import { UpdaterMarketplaceRemoteService } from "./updater-marketplace-remote.service";

/** Packages 34/41 doors under the existing settings surface. */
@Controller("settings")
export class UpdaterMarketplaceRemoteController {
  constructor(private readonly svc: UpdaterMarketplaceRemoteService) {}

  @Post("updater/feed/test")
  testFeed() { return this.svc.testFeed(); }

  @Post("updater/feed/check")
  check(@Body() body: never) { return this.svc.checkUpdate(body); }

  @Post("marketplace/remote-catalog")
  catalog() { return this.svc.remoteCatalog(); }

  @Post("updater/wipe")
  wipe(@Body() body: { key?: string }) { return this.svc.wipe(String(body?.key ?? "updater.feed")); }
}
