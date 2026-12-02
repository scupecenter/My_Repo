import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { InvoiceMatchRuleService, InvoiceMatchRuleSettings } from './invoice-match-rule.service';

/** Contract `finance` (0.15.3290, migration 3290): the invoice match rule switch of Settings > Screens > Finance hub. */
@Controller('finance-hub/invoice-match-rule')
export class InvoiceMatchRuleController {
  constructor(private readonly svc: InvoiceMatchRuleService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<InvoiceMatchRuleSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<InvoiceMatchRuleSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
