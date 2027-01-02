import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Google Meet settings (System Admin): connection test and real meeting create/update/cancel (99989). */
@Controller('settings/integrations/external/google-meet')
export class GoogleMeetSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test-connection')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.googleMeetTestConnection(body);
  }

  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined) {
    return this.svc.deleteConnection('google_meet', { reason });
  }

  @Post('meetings/:id/create')
  @HttpCode(200)
  create(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingCreate(id, body);
  }

  @Post('meetings/:id/update')
  @HttpCode(200)
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingUpdate(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.googleMeetMeetingCancel(id, body);
  }

  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.googleMeetOauthStart(body);
  }

  @Post('watch')
  @HttpCode(200)
  watch(@Body() body: unknown) {
    return this.svc.googleMeetWatch(body);
  }

  @Post('sync')
  @HttpCode(200)
  sync(@Body() body: unknown) {
    return this.svc.googleMeetSync(body);
  }

  @Get('imported')
  @Header('Cache-Control', 'no-store')
  imported() {
    return this.svc.googleMeetImported();
  }

  @Get('meetings/:id')
  @Header('Cache-Control', 'no-store')
  get(@Param('id') id: string) {
    return this.svc.googleMeetMeetingGet(id);
  }
}
