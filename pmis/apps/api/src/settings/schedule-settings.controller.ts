import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Project schedule sync settings (System Admin; migration 9622): links, import, export, runs. */
@Controller('settings/integrations/external/schedule')
export class ScheduleSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test-connection')
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.scheduleTestConnection(body);
  }

  @Post('links')
  @HttpCode(200)
  saveLink(@Body() body: unknown) {
    return this.svc.saveScheduleLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks(@Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.svc.listScheduleLinks(limit, offset);
  }

  @Get('import-template')
  @Header('Cache-Control', 'no-store')
  importTemplate() {
    return this.svc.scheduleImportTemplate();
  }

  @Post('import')
  @HttpCode(200)
  import(@Body() body: unknown) {
    return this.svc.importSchedule(body);
  }

  @Post('export')
  @HttpCode(200)
  export(@Body() body: unknown) {
    return this.svc.exportSchedule(body);
  }

  @Post('import-file')
  @HttpCode(200)
  importFile(@Body() body: unknown) {
    return this.svc.importScheduleFile(body);
  }

  @Post('sync')
  @HttpCode(200)
  sync(@Body() body: unknown) {
    return this.svc.syncSchedule(body);
  }

  @Delete('links/:id')
  @HttpCode(200)
  deleteLink(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteScheduleLink(id, body);
  }

  @Delete()
  @HttpCode(200)
  deleteAll(@Body() body: unknown) {
    return this.svc.deleteSchedule(body);
  }
}

