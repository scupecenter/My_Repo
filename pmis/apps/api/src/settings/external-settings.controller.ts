import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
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

  @ExternalCall()
  @HttpCode(200)
  @Post('pbx/test-connection')
  pbxTest(@Body() body: unknown) {
    return this.svc.pbxTestConnection(body);
  }

  @ExternalCall()
  @HttpCode(200)
  @Post('pbx/calls')
  pbxCall(@Body() body: unknown) {
    return this.svc.pbxOriginate(body);
  }

  @Post('pbx/calls/:id/hangup')
  pbxHangup(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.pbxHangup(id, body);
  }

  @Get('pbx/calls')
  @Header('Cache-Control', 'no-store')
  pbxCalls(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.pbxCalls(limit, offset);
  }

  @Get('pbx/extensions')
  @Header('Cache-Control', 'no-store')
  pbxExtensions(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.pbxExtensions(limit, offset);
  }

  @HttpCode(200)
  @Post('pbx/extensions/:id/link-user')
  pbxExtensionLinkUser(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.pbxExtensionLinkUser(id, body);
  }

  @Get('pbx/recordings')
  @Header('Cache-Control', 'no-store')
  pbxRecordings(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.pbxRecordings(limit, offset);
  }

  @Get('pbx/cdr')
  @Header('Cache-Control', 'no-store')
  pbxCdr(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.pbxCdr(limit, offset);
  }

  @Get('pbx/report')
  @Header('Cache-Control', 'no-store')
  pbxReport() {
    return this.svc.pbxReport();
  }

  @ExternalCall()
  @HttpCode(200)
  @Post('pbx/sync')
  pbxSync(@Body() body: unknown) {
    return this.svc.pbxSync(body);
  }

  @HttpCode(200)
  @Post('pbx/delete')
  pbxDelete(@Body() body: unknown) {
    return this.svc.pbxDelete(body);
  }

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

