import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ApprovalLimitsService } from './approval-limits.service';

/** The master switch of approval limits by amount (contract tag `settings`, 0.15.3824). */
@Controller()
export class ApprovalLimitsController {
  constructor(private readonly svc: ApprovalLimitsService) {}

  @Get('settings/approval-limits')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/approval-limits')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
