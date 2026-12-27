import { Body, Controller, Get, Header, Param, Post, Put, Query } from '@nestjs/common';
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
  @Post('pbx/test-connection')
  pbxTest(@Body() body: unknown) {
    return this.svc.pbxTestConnection(body);
  }

  @ExternalCall()
  @Post('pbx/calls')
  pbxCall(@Body() body: unknown) {
    return this.svc.pbxOriginate(body);
  }

  @Get('pbx/calls')
  @Header('Cache-Control', 'no-store')
  pbxCalls(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.pbxCalls(limit, offset);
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

