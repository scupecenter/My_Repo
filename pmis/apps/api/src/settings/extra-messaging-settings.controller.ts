import { Body, Controller, Delete, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import { ExternalCall } from '../auth/decorators';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Extra messaging settings (package 51, System Admin): Discord, Mattermost,
 *  Rocket.Chat, Webex, Jitsi, Viber and Signal through the main service. */
@Controller('settings/integrations/external/extra-messaging')
export class ExtraMessagingSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test-connection')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.extraMessagingTestConnection(body);
  }

  @ExternalCall()
  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: unknown) {
    return this.svc.extraMessagingNotify(body);
  }

  @Post('messages')
  @HttpCode(200)
  messages(@Body() body: unknown) {
    return this.svc.extraMessagingMessages(body);
  }

  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined,
    @Query('provider') provider?: string) {
    const kind = provider ? `extra_${provider}` : 'extra_messaging';
    return this.svc.deleteConnection(kind, { reason });
  }

  @Get('report')
  @Header('Cache-Control', 'no-store')
  report() {
    return this.svc.connectorReport();
  }

  @Get('packages')
  @Header('Cache-Control', 'no-store')
  packages(@Query('lang') lang?: string) {
    return this.svc.connectorPackages(lang === 'ar' ? 'ar' : 'en');
  }
}
