import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { FinanceBudgetService } from './finance-budget.service';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService) {}

  @Get('finance-hub/budget')
  report() {
    return this.svc.report();
  }

  @Get('settings/finance-budgets')
  async getSetting(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/finance-budgets')
  async putSetting(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSetting(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/finance-rates')
  async getRates(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getRates();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/finance-rates')
  async putRates(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putRates(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
