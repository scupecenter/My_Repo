import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoBusinessCaseService } from '../pmo-benefits/business-case.service';

/** Business-case settings (contract tag `settings`, migration 11624): stored, guarded, off by default. */
@Controller('settings')
export class PmoBusinessCaseSettingsController {
  constructor(private readonly svc: PmoBusinessCaseService) {}

  @Get('pmo-business-case')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('pmo-business-case')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

