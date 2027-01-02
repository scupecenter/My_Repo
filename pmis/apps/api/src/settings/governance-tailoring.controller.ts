import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { GovernanceService } from '../governance/governance.service';

/** Settings door for governance tailoring (97032), confined to settings/. */
@Controller('settings/governance/tailoring')
export class GovernanceTailoringSettingsController {
  constructor(private readonly svc: GovernanceService) {}

  @Get()
  async getTailoring(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPolicy('org');
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async putTailoring(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.savePolicy(auth, 'org', undefined, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
