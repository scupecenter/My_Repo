import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { HttpSecurityDto, HttpSecuritySettingsService } from './http-security-settings.service';

/** Contract 0.15.9977 (SEC27-05..08, migration 9977): GET and PUT /settings/security-http — headers, CORS, security-log defaults and the production guard on one Settings screen. */
@Controller('settings/security-http')
export class HttpSecuritySettingsController {
  constructor(private readonly svc: HttpSecuritySettingsService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<HttpSecurityDto> {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<HttpSecurityDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
