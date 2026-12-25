import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { PmoFinanceService } from '../finance-hub/pmo-finance.service';

/** PMO finance (0.15.9613, migration 9613): external funding, multi-currency, CapEx/OpEx, ledger reconciliation. */
@Controller()
export class PmoFinanceSettingsController {
  constructor(private readonly svc: PmoFinanceService) {}

  @Get('settings/pmo-finance')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-finance')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
