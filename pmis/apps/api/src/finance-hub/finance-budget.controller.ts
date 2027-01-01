import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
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
  @Post('finance/assets/capitalisations') @HttpCode(200)
  async faCapitalise(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faCapitalise(body);
  }
  @Post('finance/assets/depreciation-runs') @HttpCode(200)
  async faDepreciationRun(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faDepreciationRun(body);
  }
  @Patch('finance/assets/depreciation-runs/:id') @HttpCode(200)
  async faRunPost(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'approve');
    return this.svc.faRunPost(id, body);
  }
  @Patch('finance/assets/capitalisations/:id') @HttpCode(200)
  async faDispose(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.faDispose(id, body);
  }
  @Post('finance/accruals') @HttpCode(200)
  async accrualPropose(@Body() body: unknown) {
    await this.access.requireRegions('finance', 'edit');
    return this.svc.accrualPropose(body);
  }
  // One accrual resource door: the action (approve or reverse) and the
  // reason ride in the body, as with every status move on a resource.
  @Patch('finance/accruals/:id') @HttpCode(200)
  async accrualTransition(@Param('id') id: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'approve');
    return this.svc.accrualTransition(id, body);
  }
  @Patch('finance/periods/:code') @HttpCode(200)
  async faPeriodClose(@Param('code') code: string, @Body() body: unknown) {
    await this.access.requireRegions('finance', 'administer');
    return this.svc.faPeriodClose(code, body);
  }
}
