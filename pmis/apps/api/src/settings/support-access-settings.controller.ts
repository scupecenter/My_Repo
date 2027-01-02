import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SupportAccessService, SupportAccessSettingDto } from '../security/support-access.service';

/** Contract `settings` (0.15.191, migration 0291): the support access setting and the support grants (System Admin only). */
@Controller()
export class SupportAccessSettingsController {
  constructor(private readonly svc: SupportAccessService) {}

  @Get('settings/support-access')
  async getSetting(@Res({ passthrough: true }) res: Response): Promise<SupportAccessSettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/support-access')
  async setSetting(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SupportAccessSettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
