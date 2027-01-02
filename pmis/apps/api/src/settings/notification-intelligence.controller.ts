import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { NotificationsService } from '../notifications/notifications.service';

/** Notification intelligence settings (migration 11730): score, collapse, fatigue, explain-why. */
@Controller()
export class NotificationIntelligenceController {
  constructor(private readonly svc: NotificationsService) {}

  @Get('settings/notification-intelligence')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.intelligenceState(auth)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/notification-intelligence')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.setIntelligenceSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

