import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { CalendarSyncService } from '../calendar/calendar-sync.service';

/**
 * Google Calendar / Outlook sync (migration 99996; System Admin): account
 * linking, calendar choice, connection test, two-way synchronization and the
 * run log. Kind is 'google_calendar' or 'outlook_calendar'; off until an
 * admin links the account, picks calendars and enables it.
 */
@Controller('settings/integrations/external/:kind/calendar')
export class CalendarSyncSettingsController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status(@Param('kind') kind: string) {
    return this.svc.status(kind);
  }

  @Post('connection-test')
  @HttpCode(200)
  connectionTest(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.testConnection(kind, body);
  }

  @Get('calendars')
  @Header('Cache-Control', 'no-store')
  calendars(@Param('kind') kind: string) {
    return this.svc.listCalendars(kind);
  }

  @Post('oauth/authorization')
  @HttpCode(200)
  oauthAuthorization(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.oauthStart(kind, body);
  }

  @Post('oauth/callback')
  @HttpCode(200)
  oauthCallback(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.oauthCallback(kind, body);
  }

  @Post('synchronization')
  @HttpCode(200)
  synchronization(@Param('kind') kind: string, @Body() body: unknown) {
    return this.svc.synchronize(kind, body);
  }

  @Get('links')
  @Header('Cache-Control', 'no-store')
  links(@Param('kind') kind: string) {
    return this.svc.links(kind);
  }

  @Get('runs')
  @Header('Cache-Control', 'no-store')
  runs(@Param('kind') kind: string) {
    return this.svc.runs(kind);
  }
}
