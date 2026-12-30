import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { SettingsEngineService } from "../platform/settings-engine.service";

/** The settings engine (contract 0.15.9640): generated where-used/defaults/search and the one write door. */
@Controller()
export class SettingsEngineController {
  constructor(private readonly svc: SettingsEngineService) {}

  @Get("settings/engine/where-used")
  async whereUsed(@Auth() auth: AuthContext) {
    return this.svc.whereUsed(auth);
  }

  @Get("settings/engine/defaults")
  async defaults(@Auth() auth: AuthContext) {
    return this.svc.defaults(auth);
  }

  @Get("settings/engine/constants")
  async constants(@Auth() auth: AuthContext) {
    return this.svc.constants(auth);
  }

  @Get("settings/engine/matrix")
  async matrix(@Auth() auth: AuthContext) {
    return this.svc.matrix(auth);
  }

  @Post("settings/engine/rollback")
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.rollback(auth, body);
  }

  @Get("settings/engine/keys")
  async keys(@Auth() auth: AuthContext) {
    return this.svc.keys(auth);
  }

  @Get("settings/engine/coverage")
  async coverage(@Auth() auth: AuthContext) {
    return this.svc.coverage(auth);
  }

  @Get("settings/engine/search")
  async search(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.search(auth, query);
  }

  @Put("settings/engine/value")
  async save(@Auth() auth: AuthContext, @Body() body: unknown, @Headers("if-match") ifMatch?: string) {
    return this.svc.save(auth, body, ifMatch);
  }

  @Delete("settings/engine/value")
  async remove(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.remove(auth, body);
  }
}
