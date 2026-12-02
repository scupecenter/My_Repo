import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { LogRetentionService } from './log-retention.service';

/** The retention of the non-security logs in one place (contract tag `settings`, 0.15.3272, Settings deep review item 27). System Admin only. */
@Controller('settings')
export class LogRetentionController {
  constructor(private readonly svc: LogRetentionService) {}

  @Get('log-retention-overview')
  get(@Auth() auth: AuthContext) {
    return this.svc.overview(auth);
  }

  @Put('mail-outbox-retention')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setMailRetention(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }
}
