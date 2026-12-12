import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { ConnectMobileService } from './connect-mobile.service';

/** Settings > Connect > Mobile (9732): the one Connect Mobile settings screen — the full contract under mobile.features. */
@Controller()
export class ConnectMobileSettingsController {
  constructor(private readonly mobile: ConnectMobileService) {}

  @Get('settings/connect-mobile-features')
  async mobileSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.mobile.featuresState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/connect-mobile-features')
  async setMobileSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.mobile.setFeatures(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
