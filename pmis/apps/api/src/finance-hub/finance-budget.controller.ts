import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { FinanceBudgetService } from './finance-budget.service';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService) {}

  @Get('finance-hub/budget')
  report() {
    return this.svc.report();
  }

  // FEAT-06 versioned budget / commitments / cash forecast
  @Get('finance/budgets')
  budgets() { return this.svc.budgets(); }
  @Post('finance/budgets') @HttpCode(200)
  budgetVersionSave(@Body() body: unknown) { return this.svc.budgetVersionSave(body); }
  @Post('finance/budgets/lines') @HttpCode(200)
  budgetLineSave(@Body() body: unknown) { return this.svc.budgetLineSave(body); }
  @Post('finance/budgets/:id/import') @HttpCode(200)
  budgetImport(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.budgetImport(id, body);
  }
  @Post('finance/budgets/:id/submit') @HttpCode(200)
  budgetSubmit(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.budgetTransition(id, 'submit', body);
  }
  @Post('finance/budgets/:id/approve') @HttpCode(200)
  budgetApprove(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.budgetTransition(id, 'approve', body);
  }
  @Post('finance/budgets/:id/transfer') @HttpCode(200)
  budgetTransfer(@Body() body: unknown) { return this.svc.budgetTransfer(body); }
  @Get('finance/position')
  position(@Query('group_by') groupBy?: string) {
    return this.svc.position(groupBy ?? 'period');
  }
  @Get('finance/cash-forecast')
  cashForecast() { return this.svc.cashForecast(); }
  @Post('finance/commitments') @HttpCode(200)
  poCommitment(@Body() body: unknown) { return this.svc.poCommitment(body); }
  @Post('finance/commitments/:id/invoice') @HttpCode(200)
  commitmentInvoice(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.commitmentInvoice(id, body);
  }
  @Post('finance/budgets/migrate-legacy') @HttpCode(200)
  migrateLegacy(@Body() body: unknown) { return this.svc.migrateLegacy(body); }

}
