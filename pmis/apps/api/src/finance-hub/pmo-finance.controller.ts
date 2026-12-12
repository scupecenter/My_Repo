import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { PmoFinanceService } from './pmo-finance.service';

/** PMO finance (0.15.9613, migration 9613): external funding, multi-currency, CapEx/OpEx, ledger reconciliation. */
@Controller()
export class PmoFinanceController {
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

  @Get('pmo-finance/funding')
  funding() {
    return this.svc.funding();
  }

  @Post('pmo-finance/funding')
  @HttpCode(200)
  createFunding(@Body() body: unknown) {
    return this.svc.createFunding(body);
  }

  @Put('pmo-finance/funding/:id')
  updateFunding(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.updateFunding(id, body);
  }

  @Post('pmo-finance/funding/:id/disbursements')
  @HttpCode(200)
  addDisbursement(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.addDisbursement(id, body);
  }

  @Get('pmo-finance/fx-rates')
  fxRates() {
    return this.svc.fxRates();
  }

  @Post('pmo-finance/fx-rates')
  @HttpCode(200)
  upsertFxRate(@Body() body: unknown) {
    return this.svc.upsertFxRate(body);
  }

  @Get('pmo-finance/cost-classes')
  costClasses() {
    return this.svc.costClasses();
  }

  @Post('pmo-finance/cost-classes')
  @HttpCode(200)
  setCostClass(@Body() body: unknown) {
    return this.svc.setCostClass(body);
  }

  @Get('pmo-finance/ledger')
  ledger(@Query('status') status: string | undefined) {
    return this.svc.ledger(status);
  }

  @Post('pmo-finance/ledger/entries')
  @HttpCode(200)
  addLedgerEntry(@Body() body: unknown) {
    return this.svc.addLedgerEntry(body);
  }

  @Post('pmo-finance/ledger/entries/:entryId/matches')
  @HttpCode(200)
  matchLedger(@Param('entryId') entryId: string, @Body() body: unknown) {
    return this.svc.matchLedger(entryId, body);
  }

  @Post('pmo-finance/ledger/matches/:matchId/unmatch')
  @HttpCode(200)
  unmatchLedger(@Param('matchId') matchId: string, @Body() body: unknown) {
    return this.svc.unmatchLedger(matchId, body);
  }

  @Get('pmo-finance/ledger/reconciliation')
  reconciliation(@Query('as_of') asOf: string | undefined) {
    return this.svc.reconciliation(asOf);
  }
}
