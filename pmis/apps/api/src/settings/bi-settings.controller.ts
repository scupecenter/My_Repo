import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { BiFeedSettingDto, BiOdataSettingDto, BiSettingsService } from '../bi/bi-settings.service';

/** The BI feed setting (migration 1701), System Admin only. */
@Controller()
export class BiSettingsController {
  constructor(private readonly svc: BiSettingsService) {}

  @Get('settings/bi-feed')
  async get(@Res({ passthrough: true }) res: Response): Promise<BiFeedSettingDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/bi-feed')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<BiFeedSettingDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
