import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { BreakGlassSettingsService } from './break-glass-settings.service';

/** Settings, Security: the network ranges the break-glass account may sign in from (contract tag `settings`, migration 9537, AU-08). System Admin only. */
@Controller('settings')
export class BreakGlassSettingsController {
  constructor(private readonly svc: BreakGlassSettingsService) {}

  @Get('break-glass')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('break-glass')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
