import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WikiService, WikiSettingsDto } from '../wiki/wiki.service';

/** Settings > Documents > Pages (0.15.8066): everyone signed in reads; a System Admin writes with a reason, a step-up and If-Match (audited). */
@Controller('settings/wiki-pages')
export class WikiSettingsController {
  constructor(private readonly svc: WikiService) {}

  @Get()
  async settings(@Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
