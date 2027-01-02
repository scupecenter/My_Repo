import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { GuestAccessService, GuestAccessSettingDto } from '../security/guest-access.service';

/** Contract `settings` (0.15.730, migration 0872): the guest access setting and the guest accounts (System Admin only). */
@Controller()
export class GuestAccessSettingsController {
  constructor(private readonly svc: GuestAccessService) {}

  @Get('settings/guest-access')
  async getSetting(@Res({ passthrough: true }) res: Response): Promise<GuestAccessSettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/guest-access')
  async setSetting(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<GuestAccessSettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
