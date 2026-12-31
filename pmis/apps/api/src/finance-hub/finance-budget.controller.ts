import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { FinanceBudgetService } from './finance-budget.service';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService) {}

  @Get('finance-hub/budget')
  report() {
    return this.svc.report();
  }


  // FEAT-18 fixed assets: erp_feed by default, or system book of record
  @Get('finance/assets')
  fixedAssets() { return this.svc.fixedAssets(); }
  @Post('finance/assets/books') @HttpCode(200)
  faBookSave(@Body() body: unknown) { return this.svc.faBookSave(body); }
  @Post('finance/assets/classes') @HttpCode(200)
  assetClassSave(@Body() body: unknown) { return this.svc.assetClassSave(body); }
  @Post('finance/assets/capitalise') @HttpCode(200)
  faCapitalise(@Body() body: unknown) { return this.svc.faCapitalise(body); }
  @Post('finance/assets/depreciation-runs') @HttpCode(200)
  faDepreciationRun(@Body() body: unknown) { return this.svc.faDepreciationRun(body); }
  @Post('finance/assets/depreciation-runs/:id/post') @HttpCode(200)
  faRunPost(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.faRunPost(id, body);
  }
  @Post('finance/assets/capitalisations/:id/dispose') @HttpCode(200)
  faDispose(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.faDispose(id, body);
  }
  @Post('finance/accruals/propose') @HttpCode(200)
  accrualPropose(@Body() body: unknown) { return this.svc.accrualPropose(body); }
  @Post('finance/accruals/:id/approve') @HttpCode(200)
  accrualApprove(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.accrualTransition(id, 'approve', body);
  }
  @Post('finance/accruals/:id/reverse') @HttpCode(200)
  accrualReverse(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.accrualTransition(id, 'reverse', body);
  }
  @Post('finance/periods/close') @HttpCode(200)
  faPeriodClose(@Body() body: unknown) { return this.svc.faPeriodClose(body); }
}
