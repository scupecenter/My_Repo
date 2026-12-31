import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ExternalCall } from '../auth/decorators';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';
import { teamsCardFormatInfo } from '../integrations/teams-adaptive-card';

/** Team chat settings (System Admin): post a notification now, read the message log. */
@Controller('settings/integrations/external/teams')
export class TeamsSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @ExternalCall()
  @Post('notify')
  @HttpCode(200)
  notify(@Body() body: unknown) {
    return this.svc.teamsNotify(body);
  }

  @Get('card-format')
  @Header('Cache-Control', 'no-store')
  cardFormat() {
    return teamsCardFormatInfo();
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages() {
    return this.svc.teamsMessages();
  }

  @Post('test-connection')
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.teamsTestConnection(body);
  }

  @Post('subscriptions')
  @HttpCode(200)
  subscriptions(@Body() body: unknown) {
    return this.svc.teamsSubscriptions(body);
  }

  @Post('dispatch')
  @HttpCode(200)
  dispatch(@Body() body: unknown) {
    return this.svc.teamsDispatch(body);
  }

  @Get('meetings/:id')
  @Header('Cache-Control', 'no-store')
  meetingLink(@Param('id') id: string) {
    return this.svc.teamsMeetingGet(id);
  }

  @Post('meetings/:id/create')
  @HttpCode(200)
  meetingCreate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingCreate(id, body);
  }

  @Post('meetings/:id/update')
  @HttpCode(200)
  meetingUpdate(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingUpdate(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  meetingCancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingCancel(id, body);
  }

  @Post('meetings/:id/sync')
  @HttpCode(200)
  meetingSync(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.teamsMeetingSync(id, body);
  }
}

