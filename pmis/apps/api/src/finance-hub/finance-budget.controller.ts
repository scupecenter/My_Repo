import { Controller, Get } from '@nestjs/common';
import { FinanceBudgetService } from './finance-budget.service';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService) {}

  @Get('finance-hub/budget')
  report() {
    return this.svc.report();
  }

}
