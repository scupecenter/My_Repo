import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { CalendarSyncService } from './calendar-sync.service';

/** The public callback is limited per address: a person finishes it once, so this is generous. */
const CALLBACK_PER_MINUTE = 20;

/** Two-way Google/Outlook calendar sync (contract 0.15.4252, FT-17, migration 4252; the state and owner hardening is 0.15.9156, migration 9162). */
@Controller('me/calendar-sync')
export class CalendarSyncController {
  constructor(
    private readonly svc: CalendarSyncService,
    private readonly limiter: RateLimiter,
  ) {}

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
  start(@Auth() auth: AuthContext, @Param('provider') provider: string, @Res({ passthrough: true }) res: Response) {
    return this.svc.startAuth(auth, provider, res);
  }

  /** The OAuth callback: public, rate limited per address; the single-use state (with this browser's binding cookie) names the person. */
  @Public()
  @Get('callback')
  async callback(@Query('code') code: unknown, @Query('state') state: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const wait = await this.limiter.hit(`calendar-callback:${req.ip ?? 'unknown'}`, CALLBACK_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const binding = this.svc.bindingFrom(req);
    this.svc.clearBinding(res);
    return this.svc.callback(code, state, binding);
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
