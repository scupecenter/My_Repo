import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { CalendarSyncService } from './calendar-sync.service';

/** Two-way Google/Outlook calendar sync (contract 0.15.4252, FT-17, migration 4252). */
@Controller('me/calendar-sync')
export class CalendarSyncController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  /** The caller's own upcoming events from the connected calendars (read only, never stored). */
  @Get('events')
  events(@Auth() auth: AuthContext) {
    return this.svc.events(auth);
  }

  @Post('auth/:provider')
  @HttpCode(200)
  start(@Auth() auth: AuthContext, @Param('provider') provider: string) {
    return this.svc.startAuth(auth, provider);
  }

  /** The OAuth callback: public, the HMAC state carries the user. */
  @Public()
  @Get('callback')
  callback(@Query('code') code: string | undefined, @Query('state') state: string | undefined) {
    return this.svc.callback(code, state);
  }

  @Post(':id/sync')
  @HttpCode(200)
  sync(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.syncNow(auth, id);
  }

  @Delete(':id')
  remove(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.remove(auth, id);
  }
}

/** Admin, Settings > SLA and time > Calendar (contract 0.15.4259, migration 4259): the on/off switch, the polling and the OAuth client of each provider. */
@Controller('settings/calendar-sync')
export class CalendarSyncAdminController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.adminState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.adminSet(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('apps/:provider')
  setApp(@Param('provider') provider: string, @Body() body: unknown) {
    return this.svc.adminSetApp(provider, body);
  }
}
