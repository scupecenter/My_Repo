import { Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { CalendarSyncService } from './calendar-sync.service';

/** Two-way Google/Outlook calendar sync (contract 0.15.4252, FT-17, migration 4252). */
@Controller('me/calendar-sync')
export class CalendarSyncController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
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
