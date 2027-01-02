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

  @Get("settings/transfer/export")
  async transferExport(@Auth() auth: AuthContext) {
    return this.svc.transferExport(auth);
  }

  @Post("settings/transfer/preview")
  @HttpCode(200)
  async transferPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.transferPreview(auth, body);
  }

  @Post("settings/transfer/import")
  @HttpCode(200)
  async transferImport(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.transferImport(auth, body);
  }

  @Post("settings/transfer/signing-key")
  @HttpCode(200)
  async transferSigningKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.transferSigningKey(auth, body);
  }

  @Get("settings/readiness")
  async readiness(@Auth() auth: AuthContext) {
    return this.svc.readiness(auth);
  }

  @Get("settings/report-embeds")
  async reportEmbeds(@Auth() auth: AuthContext) {
    return this.svc.reportEmbeds(auth);
  }

  @Put("settings/report-embeds")
  async saveReportEmbeds(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveReportEmbeds(auth, body);
  }

  @Post("settings/engine/restore-default")
  @HttpCode(200)
  async restoreDefault(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.restoreDefault(auth, body);
  }

  @Get("settings/engine/scope-consumers")
  async scopeConsumers(@Auth() auth: AuthContext) {
    return this.svc.scopeConsumers(auth);
  }

  @Get("settings/engine/direct-readers")
  async directReaders(@Auth() auth: AuthContext) {
    return this.svc.directReaders(auth);
  }

  @Post("settings/engine/pmo-enforce")
  @HttpCode(200)
  async pmoEnforce(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.pmoEnforce(auth, body);
  }

  @Delete("settings/engine/value")
  async remove(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.remove(auth, body);
  }
}
