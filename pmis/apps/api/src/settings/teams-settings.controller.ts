import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { ExternalCall } from '../auth/decorators';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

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

  /** CON-06 delegated consent (consented account posts to the channel). */
  @Post('delegated/start')
  @HttpCode(200)
  delegatedStart(@Body() body: unknown) {
    return this.svc.teamsDelegatedStart(body);
  }

  @Public()
  @Get('delegated/callback')
  @Header('Cache-Control', 'no-store')
  async delegatedCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Res() res: { redirect: (status: number, url: string) => void },
  ) {
    const ok = await this.svc.teamsDelegatedCallback(code ?? '', state ?? '');
    res.redirect(303, `/admin/settings/security/integrations?oauth=${ok ? 'teams-delegated-connected' : 'teams-delegated-failed'}`);
  }

  @Get('delegated/status')
  @Header('Cache-Control', 'no-store')
  delegatedStatus() {
    return this.svc.teamsDelegatedStatus();
  }

  @Post('delegated/disconnect')
  @HttpCode(200)
  delegatedDisconnect(@Body() body: unknown) {
    return this.svc.teamsDelegatedDisconnect(body);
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

