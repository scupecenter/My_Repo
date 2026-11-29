import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PresenceSharingService, PresenceSettingsDto } from './presence-sharing.service';

/** Contract `settings` (0.15.903, migration 0903): opt-in online presence, visible to specified roles only. */
@Controller()
export class PresenceSharingController {
  constructor(private readonly svc: PresenceSharingService) {}

  @Get('me/presence-share')
  me() {
    return this.svc.me();
  }

  @Put('me/presence-share')
  setMe(@Body() body: unknown) {
    return this.svc.setMe(body);
  }

  @Get('settings/presence-settings')
  async getSettings(@Res({ passthrough: true }) res: Response): Promise<PresenceSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/presence-settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PresenceSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('presence/online')
  online() {
    return this.svc.online();
  }
}
