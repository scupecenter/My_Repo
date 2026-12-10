import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SettingHistoryDto, SettingHistorySettingsDto, SettingHistoryService } from './setting-history.service';

/** Contract 0.15.940 (SL-4): the history of one setting, and the switches of the history (System Admin). */
@Controller()
export class SettingHistoryController {
  constructor(private readonly svc: SettingHistoryService) {}

  @Get('settings/history')
  history(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>): Promise<SettingHistoryDto> {
    return this.svc.history(auth, q);
  }

  @Get('settings/setting-history')
  async settings(@Res({ passthrough: true }) res: Response): Promise<SettingHistorySettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/setting-history')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SettingHistorySettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
