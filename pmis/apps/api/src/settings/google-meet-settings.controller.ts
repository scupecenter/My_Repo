import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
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

  @Get('meetings/:id')
  @Header('Cache-Control', 'no-store')
  get(@Param('id') id: string) {
    return this.svc.googleMeetMeetingGet(id);
  }
}
