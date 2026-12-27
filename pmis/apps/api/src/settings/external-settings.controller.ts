import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ExternalCall } from '../auth/decorators';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Settings > Integrations (System Admin): enable each integration, its config and its secret. */
@Controller('settings/integrations/external')
export class ExternalSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.listSettings();
  }

  /** SCIM Test/Verify (package 14): proves the sealed token against the real SCIM door. */
  @Post('scim/test')
  @HttpCode(200)
  testScim() {
    return this.svc.testScim();
  }

  /** SCIM full delete (package 14): setting, sealed secret and identity links removed, reason audited. */
  @Delete('scim')
  @HttpCode(200)
  deleteScim(@Body() body: unknown) {
    return this.svc.deleteScimSetting(body);
  }

  @Get('scim/catalog')
  @Header('Cache-Control', 'no-store')
  scimCatalog() { return this.svc.scimCatalog(); }

  @Get('scim/report-center')
  @Header('Cache-Control', 'no-store')
  scimReportCenter() { return this.svc.scimReportCenter(); }

  @Get('scim/mobile-summary')
  @Header('Cache-Control', 'no-store')
  scimMobileSummary() { return this.svc.scimMobileSummary(); }

  @Get('scim/relations')
  @Header('Cache-Control', 'no-store')
  scimRelations() { return this.svc.scimRelations(); }

  @Put(':kind')
  save(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.saveSetting(kind, body);
  }

  @Post(':kind/sync/links')
  saveLink(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.saveLink(kind, body);
  }

  @Get(':kind/sync/links')
  @Header('Cache-Control', 'no-store')
  listLinks(@Param('kind') kind: string) {
    return this.svc.listLinks(kind);
  }

  @ExternalCall()
  @Post(':kind/sync-runs')
  runSync(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.runSyncNow(kind, body);
  }

  @ExternalCall()
  @Post(':kind/sync/links/:id/push')
  pushLink(@Param('kind') kind: string, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.pushLink(kind, id, body);
  }
}

