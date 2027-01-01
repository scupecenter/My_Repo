import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { PmoFinanceService } from './pmo-finance.service';
import { FinanceBudgetService } from './finance-budget.service';

/** PMO finance (0.15.9613, migration 9613): external funding, multi-currency, CapEx/OpEx, ledger reconciliation. */
@Controller()
export class PmoFinanceController {
  constructor(private readonly svc: PmoFinanceService,
    private readonly budget: FinanceBudgetService) {}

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

  // FEAT-18 fixed-asset writes ride this existing ledger door as one
  // unified action (fixed_assets_action in the body, finance
  // edit/approve/administer per action; engines guard Q23). A body
  // without the discriminator is a ledger entry, unchanged.
  @Post('pmo-finance/ledger/entries')
  @HttpCode(200)
  addLedgerEntry(@Body() body: unknown) {
    if (body !== null && typeof body === 'object'
      && 'fixed_assets_action' in body) {
      return this.budget.fixedAssetsAction(body);
    }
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
