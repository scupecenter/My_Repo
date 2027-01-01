import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { FinanceBudgetService } from './finance-budget.service';
import { AccessService } from '../access/access.service';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService,
    private readonly access: AccessService) {}

  @Get('finance-hub/budget')
  report() {
    return this.svc.report();
  }


  // FEAT-18 fixed assets: erp_feed by default, or system book of record.
  // V14-02: the finance permission is required at the controller and again
  // in the service; the database doors repeat it with site/project scope
  // (all regions for the global books, runs and period close).
  @Get('finance/assets')
  async fixedAssets() {
    await this.access.requireRegions('finance', 'view');
    return this.svc.fixedAssets();
  }
  @Post('finance/assets/books') @HttpCode(200)
  async faBookSave(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faBookSave(body);
  }
  @Post('finance/assets/classes') @HttpCode(200)
  async assetClassSave(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.assetClassSave(body);
  }
  @Post('finance/assets/capitalise') @HttpCode(200)
  async faCapitalise(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faCapitalise(body);
  }
  @Post('finance/assets/depreciation-runs') @HttpCode(200)
  async faDepreciationRun(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faDepreciationRun(body);
  }
  @Post('finance/assets/depreciation-runs/:id/post') @HttpCode(200)
  async faRunPost(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'approve');
    return this.svc.faRunPost(id, body);
  }
  @Post('finance/assets/capitalisations/:id/dispose') @HttpCode(200)
  async faDispose(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faDispose(id, body);
  }
  @Post('finance/accruals/propose') @HttpCode(200)
  async accrualPropose(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.accrualPropose(body);
  }
  @Post('finance/accruals/:id/approve') @HttpCode(200)
  async accrualApprove(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'approve');
    return this.svc.accrualTransition(id, 'approve', body);
  }
  @Post('finance/accruals/:id/reverse') @HttpCode(200)
  async accrualReverse(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'approve');
    return this.svc.accrualTransition(id, 'reverse', body);
  }
  @Post('finance/periods/close') @HttpCode(200)
  async faPeriodClose(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'administer');
    return this.svc.faPeriodClose(body);
  }
}
