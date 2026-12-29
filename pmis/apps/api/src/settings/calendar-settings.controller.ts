import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';
import { ExternalCall } from '../common/decorators';

/** Calendar sync settings (System Admin; migration 9993): links, push, pull, busy times. */
@Controller('settings/integrations/external/calendar')
export class CalendarSettingsController {
  constructor(private readonly svc: ExternalIntegrationsService) {}

  @Post('links')
  @HttpCode(200)
  saveLink(@Body() body: unknown) {
    return this.svc.saveCalendarLink(body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  listLinks() {
    return this.svc.listCalendarLinks();
  }

  @Post('links/:id/push')
  @ExternalCall()
  @HttpCode(200)
  pushLink(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.pushCalendarLink(id, body);
  }

  @Post('test-connection')
  @ExternalCall()
  @HttpCode(200)
  testConnection(@Body() body: unknown) {
    return this.svc.calendarTestConnection(body);
  }

  /** Full delete: config, sealed secret, links, log, per-person connections and outbox. */
  @Delete()
  @HttpCode(200)
  deleteAll(@Body() body: unknown) {
    const reason = (body as { reason?: unknown })?.reason;
    return this.svc.deleteCalendar(typeof reason === 'string' ? reason : '');
  }

  @Post('pull')
  @ExternalCall()
  @HttpCode(200)
  pull(@Body() body: unknown) {
    return this.svc.pullCalendar(body);
  }

  @Get('freebusy')
  @ExternalCall()
  @Header('Cache-Control', 'no-store')
  freeBusy(@Query('time_min') timeMin: string | undefined, @Query('time_max') timeMax: string | undefined) {
    return this.svc.calendarFreeBusy(timeMin, timeMax);
  }
}
