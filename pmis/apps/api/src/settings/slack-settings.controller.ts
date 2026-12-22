import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Channel chat settings (System Admin): notify, test, channels, OAuth start, dispatch, message log. */
@Controller('settings/integrations/external/slack')
export class SlackSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: unknown) {
    return this.svc.slackNotify(body);
  }

  @Post('test')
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

  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.slackOauthStart(body);
  }

  @Post('dispatch')
  @HttpCode(200)
  dispatch(@Body() body: unknown) {
    return this.svc.slackDispatch(body);
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.slackMessages();
  }
}
