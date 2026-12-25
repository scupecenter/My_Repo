import { Controller, Get } from '@nestjs/common';
import { FinanceControlsService } from './finance-controls.service';
import { FinanceHubService } from './finance-hub.service';

/** The Finance hub landing page: read-only summary cards over the financial_advances and invoices registers. Read only. */
@Controller('finance-hub')
export class FinanceHubController {
  constructor(private readonly hub: FinanceHubService, private readonly controls: FinanceControlsService) {}

  /** GR-7: the finance controls (3-way match, duplicate invoices, custody per person), derived and read only. */
  @Get('controls')
  financeControls() {
    return this.controls.controls();
  }

  /** Payment Milestone linked to contract/PO/IPC (999997): tranches per milestone, derived and read only; the milestone weight counts computationally only while its Settings switch is on. */
  @Get('payment-milestones')
  paymentMilestones() {
    return this.controls.paymentMilestones();
  }

  /** O&M 7/8 (999726): FAC retention release, CAPEX/OPEX, bonds, final account, capitalized assets and DLP routing, derived and read only. */
  @Get('om-fac-retention')
  omFacRetention() {
    return this.controls.omFacSummary();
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
}
