import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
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

  @Get('summary')
  summary() {
    return this.hub.summary();
  }

  /** The outstanding-advances money tile (0.15.1004, B4): open advances per custodian and site, read only. */
  @Get('outstanding')
  outstanding() {
    return this.hub.outstanding();
  }

  // FEAT-10/DOM-30 leases and tower sharing
  @Get('leases')
  leases() { return this.hub.leases(); }
  @Post('leases') @HttpCode(200)
  leaseSave(@Body() body: unknown) { return this.hub.leaseSave(body); }
  @Post('leases/:id/approve') @HttpCode(200)
  leaseApprove(@Param('id') id: string, @Body() body: unknown) {
    return this.hub.leaseApprove(id, body);
  }
  @Post('leases/:id/renew') @HttpCode(200)
  leaseRenew(@Param('id') id: string, @Body() body: unknown) {
    return this.hub.leaseTransition(id, 'renew', body);
  }
  @Post('leases/:id/terminate') @HttpCode(200)
  leaseTerminate(@Param('id') id: string, @Body() body: unknown) {
    return this.hub.leaseTransition(id, 'terminate', body);
  }
  @Post('leases/lines/:lineId/pay') @HttpCode(200)
  leaseLinePay(@Param('lineId') lineId: string, @Body() body: unknown) {
    return this.hub.leaseLinePay(lineId, body);
  }
  @Post('sharing/agreements') @HttpCode(200)
  sharingSave(@Body() body: unknown) { return this.hub.sharingSave(body); }
}
