import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';

/** Zoom settings (System Admin): test, OAuth connect, meetings, invites, recordings, queue. */
@Controller('settings/integrations/external/zoom')
export class ZoomSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('test')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.zoomTestConnection(body);
  }

  @Delete('connection')
  @HttpCode(200)
  deleteConnection(@Query('reason') reason: string | undefined) {
    return this.svc.deleteConnection('zoom', { reason });
  }

  @Post('oauth/start')
  @HttpCode(200)
  oauthStart(@Body() body: unknown) {
    return this.svc.zoomOauthStart(body);
  }

  @Get('meetings')
  @Header('Cache-Control', 'no-store')
  meetings() {
    return this.svc.zoomMeetings();
  }

  @Post('meetings')
  @HttpCode(200)
  createMeeting(@Body() body: unknown) {
    return this.svc.zoomCreateMeeting(body);
  }

  @Post('meetings/:id/invites')
  @HttpCode(200)
  invites(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomAddInvites(id, body);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomCancelMeeting(id, body);
  }

  @Post('meetings/:id/sync-artifacts')
  @HttpCode(200)
  syncArtifacts(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomSyncArtifacts(id, body);
  }

  @Post('meetings/:id/sync-attendance')
  @HttpCode(200)
  syncAttendance(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.zoomSyncAttendance(id, body);
  }

  @Post('queue/process')
  @HttpCode(200)
  processQueue(@Body() body: unknown) {
    return this.svc.zoomProcessQueue(body);
  }
}

