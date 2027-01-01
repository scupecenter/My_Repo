import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { FinanceControlsService } from './finance-controls.service';
import { FinanceHubService } from './finance-hub.service';
import { AccessService } from '../access/access.service';

/** The Finance hub landing page: read-only summary cards over the financial_advances and invoices registers. Read only. */
@Controller('finance-hub')
export class FinanceHubController {
  constructor(private readonly hub: FinanceHubService, private readonly controls: FinanceControlsService,
    private readonly access: AccessService) {}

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

  // FEAT-10/DOM-30 leases and tower sharing. V14-02: the property permission
  // is required at the controller and again in the service; the database
  // doors repeat it with the site region scope, so no layer alone widens it.
  @Get('leases')
  async leases() {
    await this.access.requireRegions('property', 'view');
    return this.hub.leases();
  }
  @Post('leases') @HttpCode(200)
  async leaseSave(@Body() body: unknown) {
    await this.access.requireRegions('property', 'edit');
    return this.hub.leaseSave(body);
  }
  // One merged resource door for the three lease transitions (approve,
  // renew, terminate): the action travels in the body, so no verb segment
  // is added to the route. Approve still requires the property approve
  // permission; renew/terminate require edit, here and in the service.
  @Patch('leases/:id') @HttpCode(200)
  async leaseTransition(@Param('id') id: string, @Body() body: unknown) {
    const action = (body as { action?: unknown } | null)?.action;
    await this.access.requireRegions('property', action === 'approve' ? 'approve' : 'edit');
    return this.hub.leaseTransition(id, body);
  }
  @Post('leases/lines/:lineId/pay') @HttpCode(200)
  async leaseLinePay(@Param('lineId') lineId: string, @Body() body: unknown) {
    await this.access.requireRegions('property', 'edit');
    return this.hub.leaseLinePay(lineId, body);
  }
  @Post('sharing/agreements') @HttpCode(200)
  async sharingSave(@Body() body: unknown) {
    await this.access.requireRegions('property', 'edit');
    return this.hub.sharingSave(body);
  }
}
