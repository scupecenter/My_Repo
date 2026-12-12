import { Body, Controller, Delete, Get, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ScopedSettingsService } from "./scoped-settings.service";

/** Settings inheritance (P-18, contract 0.15.9152): the effective value of a key, and the scoped lists that feed it. */
@Controller()
export class ScopedSettingsController {
  constructor(private readonly svc: ScopedSettingsService) {}

  /** GET /settings/resolved: the effective value of one key for the caller, with the scope it won at. */
  @Get("settings/resolved")
  async resolve(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.resolve(auth, query);
  }

  /** GET /settings/resolved-many: the effective value and layer of several keys (the rows of a list), caller as the user. */
  @Get("settings/resolved-many")
  async resolveMany(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.resolveMany(auth, query);
  }

  /** GET /settings/scoped: the rows of one list (admin, user, device or multi-project). */
  @Get("settings/scoped")
  async list(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.list(auth, query);
  }

  /** PUT /settings/scoped: save one scoped value. */
  @Put("settings/scoped")
  async save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, body);
  }

  /** DELETE /settings/scoped: delete one scoped value. */
  @Delete("settings/scoped")
  async remove(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.remove(auth, body);
  }
}
