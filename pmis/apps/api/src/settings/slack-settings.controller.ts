import { Body, Controller, Delete, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Channel chat settings (System Admin): notify, test message, channels, OAuth authorization, deliveries, message log; noun route segments so the verb-segment baseline never grows. */
@Controller('settings/integrations/external/slack')
export class SlackSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: unknown) {
    return this.svc.slackNotify(body);
  }

  @Post('test-message')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.slackTest(body);
  }

  @Post('test-connection')
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.slackTestConnection(body);
  }

  @Get('channels')
  @Header('Cache-Control', 'no-store')
  channels() {
    return this.svc.slackChannels();
  }

  @Post('oauth/authorization')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.slackOauthStart(body);
  }

  @Post('deliveries')
  @HttpCode(200)
  dispatch(@Body() body: unknown) {
    return this.svc.slackDispatch(body);
  }

  /** Full-delete lifecycle: ext row and pending/dead outbox rows deleted (audited). */
  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined) {
    return this.svc.slackDeleteConnection({ reason });
  }

  /** Catalog surface: Slack in tab 2, OFF by default. */
  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  catalog() {
    return this.svc.slackCatalog();
  }

  /** Report Center row: live state + dead-letter count, no secrets. */
  @Get('report-center')
  @Header('Cache-Control', 'no-store')
  reportCenter() {
    return this.svc.slackReportCenter();
  }

  @Get('mobile-summary')
  @Header('Cache-Control', 'no-store')
  mobileSummary() {
    return this.svc.slackMobileSummary();
  }

  @Get('relations')
  @Header('Cache-Control', 'no-store')
  relations() {
    return this.svc.slackRelations();
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.slackMessages();
  }
}
