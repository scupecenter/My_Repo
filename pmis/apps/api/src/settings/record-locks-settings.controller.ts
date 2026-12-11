import { Body, Controller, Get, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { RecordLocksSettingsService } from "./record-locks-settings.service";

/** Contract tag `settings`: the record-lock switch and rules (migration 10020, L4-1). */
@Controller("settings/record-locks")
export class RecordLocksSettingsController {
  constructor(private readonly settings: RecordLocksSettingsService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.settings.get(auth);
  }

  @Put()
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.settings.save(auth, body);
  }
}
