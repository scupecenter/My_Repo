import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { CompanyStatusPolicyService } from './company-status-policy.service';

/** Q294 (migration 0880): warn or block for a Suspended or Blacklisted company on new orders. See company-status-policy.service.ts. */
@Controller()
export class CompanyStatusPolicyController {
  constructor(private readonly svc: CompanyStatusPolicyService) {}

  @Get('settings/company-status-policy')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/company-status-policy')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
