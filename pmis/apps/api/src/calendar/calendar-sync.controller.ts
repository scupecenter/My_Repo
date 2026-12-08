import { Controller, Delete, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { CalendarSyncService } from './calendar-sync.service';

/** The public callback is limited per address: a person finishes it once, so this is generous. */
const CALLBACK_PER_MINUTE = 20;

/** Two-way Google/Outlook calendar sync (contract 0.15.4252, FT-17, migration 4252). */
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

  @Post('auth/:provider')
  @HttpCode(200)
  start(@Auth() auth: AuthContext, @Param('provider') provider: string) {
    return this.svc.startAuth(auth, provider);
  }

  /** The OAuth callback: public, rate limited per address, the HMAC state carries the user. */
  @Public()
  @Get('callback')
  async callback(@Query('code') code: string | undefined, @Query('state') state: string | undefined, @Req() req: Request) {
    const wait = await this.limiter.hit(`calendar-callback:${req.ip ?? 'unknown'}`, CALLBACK_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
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
