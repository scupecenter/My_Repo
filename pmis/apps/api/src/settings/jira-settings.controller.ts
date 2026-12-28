import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Jira tracker sync (FT-42, migration 9625): connection test, native webhook
 *  registration management, link import, manual run-now and the run history. The
 *  scheduled tick (JobsService, registry code jira_sync) runs the same pass; the
 *  interval, direction and conflict policy are read from the stored Jira config.
 *  Route segments are nouns (test-connection, imports, sync-runs,
 *  webhook-registrations) so the verb-segment baseline never grows. */
@Controller('settings/integrations/external/jira')
export class JiraSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test-connection')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.jiraTestConnection(body);
  }

  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined) {
    return this.svc.jiraDeleteConnection({ reason });
  }

  @Get('webhook-registrations')
  @Header('Cache-Control', 'no-store')
  webhookRegistrations() {
    return this.svc.jiraWebhookRegistrations();
  }

  @Post('webhook-registrations')
  webhookRegistrationCreate(@Body() body: unknown) {
    return this.svc.jiraWebhookRegistrationCreate(body);
  }

  @Delete('webhook-registrations/:id')
  @HttpCode(200)
  webhookRegistrationDelete(@Param('id') id: string, @Query('reason') reason: string | undefined) {
    return this.svc.jiraWebhookRegistrationDelete(id, { reason });
  }

  @Get('import-template')
  @Header('Cache-Control', 'no-store')
  importTemplate() {
    return this.svc.jiraImportTemplate();
  }

  @Post('imports')
  import(@Body() body: unknown) {
    return this.svc.jiraImport(body);
  }

  @Post('issues')
  createIssue(@Body() body: unknown) {
    return this.svc.jiraCreateIssue(body);
  }

  @Get('issues')
  @Header('Cache-Control', 'no-store')
  issues() {
    return this.svc.jiraIssues();
  }

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status() {
    return this.svc.jiraConnectionStatus();
  }

  @Post('sync-runs')
  syncNow(@Body() body: unknown) {
    return this.svc.jiraSyncNow(body);
  }

  @Get('sync-runs')
  @Header('Cache-Control', 'no-store')
  syncRuns() {
    return this.svc.jiraSyncRuns();
  }
}
