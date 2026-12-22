import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { NotificationsService } from '../notifications/notifications.service';

/** PMI/PRINCE2 communications settings (migration 12112). */
@Controller()
export class PmiCommunicationsSettingsController {
  constructor(private readonly svc: NotificationsService) {}

  @Get('settings/pmi-communications')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.pmiCommunicationsState()) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmi-communications')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.savePmiCommunicationsSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
