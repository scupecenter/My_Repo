import { FinanceOrdersService } from './finance-orders.service';
import { Controller, Get } from '@nestjs/common';
import { FinanceControlsService } from './finance-controls.service';
import { FinanceOrdersService } from './finance-orders.service';
import { FinanceHubService } from './finance-hub.service';

/** The Finance hub landing page: read-only summary cards over the financial_advances and invoices registers. Read only. */
@Controller('finance-hub')
export class FinanceHubController {
  constructor(private readonly hub: FinanceHubService, private readonly controls: FinanceControlsService, private readonly orders: FinanceOrdersService) {}

  /** GR-7: the finance controls (3-way match, duplicate invoices, custody per person), derived and read only. */
  @Get('controls')
  financeControls() {
    return this.controls.controls();
  }

  /** FINAL-H1: budget, committed, invoiced and advances per order, derived and read only. */
  @Get('orders')
  financeOrders() {
    return this.orders.orders();
  }

  @Get('summary')
  summary() {
    return this.hub.summary();
  }

  /** The outstanding-advances money tile (0.15.1004, B4): open advances per custodian and site, read only. */
  @Get('outstanding')
  outstanding() {
    return this.hub.outstanding();
  }
  @Get('orders')
  financeOrders() {
    return this.orders.orders();
  }
}
