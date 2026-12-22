import { Body, Controller, Delete, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Jira tracker sync (FT-42, migration 9625): manual run-now and the run history. The scheduled
 *  tick (JobsService, registry code jira_sync) runs the same pass; the interval, direction and
 *  conflict policy are read from the stored Jira config. */
@Controller('settings/integrations/external/jira')
export class JiraSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.jiraTestConnection(body);
  }

  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined) {
    return this.svc.jiraDeleteConnection({ reason });
  }

  @Get('import-template')
  @Header('Cache-Control', 'no-store')
  importTemplate() {
    return this.svc.jiraImportTemplate();
  }

  @Post('import')
  import(@Body() body: unknown) {
    return this.svc.jiraImport(body);
  }

  @Post('sync')
  syncNow(@Body() body: unknown) {
    return this.svc.jiraSyncNow(body);
  }

  @Get('sync/runs')
  @Header('Cache-Control', 'no-store')
  syncRuns() {
    return this.svc.jiraSyncRuns();
  }
}
