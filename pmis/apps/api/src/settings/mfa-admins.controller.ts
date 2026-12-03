import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MfaAdminsService } from './mfa-admins.service';

/**
 * Contract `settings` (0.15.3011, migration 3011): GET and PUT /settings/mfa-admins, the two-factor policy for System
 * Admin accounts. System Admin only; the write needs a reason, step-up and If-Match and is audited.
 */
@Controller('settings/mfa-admins')
export class MfaAdminsController {
  constructor(private readonly svc: MfaAdminsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
