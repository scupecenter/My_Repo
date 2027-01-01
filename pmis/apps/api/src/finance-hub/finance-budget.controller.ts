import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { FinanceBudgetService } from './finance-budget.service';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';

/** Budget and cost tracking (contract 0.15.673, migration 0673): the planned budgets (Settings) and the planned versus actual report. */
@Controller()
export class FinanceBudgetController {
  constructor(private readonly svc: FinanceBudgetService,
    private readonly access: AccessService) {}

  // FEAT-18 fixed assets read rides this existing finance report door
  // (engines guard: reuse an existing door, no new controller route):
  // ?view=fixed-assets returns the books, classes, capitalisations with
  // net book value, runs, accruals, periods and mode (erp_feed by
  // default, or system book of record) under the finance view
  // permission; without the view the budget report is unchanged.
  // FEAT-18 writes ride the existing ledger door as one unified action
  // (POST pmo-finance/ledger/entries, fixed_assets_action in the body).
  @Get('finance-hub/budget')
  async report(@Query('view') view: string | undefined) {
    const v = parse(z.enum(['budget', 'fixed-assets']).optional(), view);
    if (v === 'fixed-assets') {
      await this.access.requireRegions('finance', 'view');
      return this.svc.fixedAssets();
    }
    return this.svc.report();
  }
}
