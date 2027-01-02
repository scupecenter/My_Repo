import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SiteTemplatesService } from './site-templates.service';

/** Site templates library (contract tags `settings` and `sites`, migration 8027). */
@Controller()
export class SiteTemplatesController {
  constructor(private readonly svc: SiteTemplatesService) {}

  @Get('settings/site-templates')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/site-templates')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('site-templates')
  options(@Auth() auth: AuthContext) {
    return this.svc.options(auth);
  }
}
