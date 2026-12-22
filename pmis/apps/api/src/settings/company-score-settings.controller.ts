import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { CompanyScoreService } from '../contractors/company-score.service';

/** K5 (migration 0878): the company score, its settings and the manual input. See docs/plans/specs/k5-company-score-engine.md. */
@Controller()
export class CompanyScoreSettingsController {
  constructor(private readonly svc: CompanyScoreService) {}

  @Get('settings/company-score')
  async config(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getConfig(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/company-score')
  async setConfig(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putConfig(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/company-score/custom-factors')
  async custom(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getCustom(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/company-score/custom-factors')
  async setCustom(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putCustom(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
