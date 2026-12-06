import { Controller, Get } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SettingsDefaultsService } from "./settings-defaults.service";

/** The shipped value of each saved setting and whether it was changed (contract tag `settings`, 0.15.1391). Read only. */
@Controller("settings/defaults")
export class SettingsDefaultsController {
  constructor(private readonly svc: SettingsDefaultsService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.svc.get(auth);
  }
}
