import { Controller, Get } from "@nestjs/common";
import { InstallationService } from "./installation.service";

/** Settings > Data > Installation: read only (contract tag `settings`, 0.15.2794). */
@Controller()
export class InstallationController {
  constructor(private readonly svc: InstallationService) {}

  @Get("settings/installation")
  get() {
    return this.svc.get();
  }
}
