import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ApiTokenSettingDto, ApiTokensService } from '../security/api-tokens.service';

/** Contract `settings` (0.15.731, migration 0890): the API token setting (System Admin) and the personal API tokens. */
@Controller()
export class ApiTokensSettingsController {
  constructor(private readonly svc: ApiTokensService) {}

  @Get('settings/api-tokens')
  async getSetting(@Res({ passthrough: true }) res: Response): Promise<ApiTokenSettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/api-tokens')
  async setSetting(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ApiTokenSettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
