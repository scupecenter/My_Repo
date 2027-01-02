import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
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
  async summary(@Query() query: Record<string, unknown>) {
    // ?view=outstanding: the outstanding-advances money tile (0.15.1004, B4).
    if (query.view === 'outstanding') return this.hub.outstanding();
    // FEAT-10/DOM-30 ?view=leases: leases/sharing/KPI, property view required
    // here and again in the service and the database doors (V14-02).
    if (query.view === 'leases') {
      await this.access.requireRegions('property', 'view');
      return this.hub.leases();
    }
    return this.hub.summary();
  }

  // FEAT-10/DOM-30 leases and tower sharing: one write door. The body
  // action selects save (absent/'save'), approve/renew/terminate (with id),
  // pay-line (with line_id) or sharing. V14-02: the property permission is
  // required at the controller and again in the service; the database
  // doors repeat it with the site region scope, so no layer alone widens
  // it. Approve requires the property approve permission; the rest edit.
  @Post('leases') @HttpCode(200)
  async leasePost(@Body() body: unknown) {
    const action = (body as { action?: unknown } | null)?.action;
    await this.access.requireRegions('property', action === 'approve' ? 'approve' : 'edit');
    return this.hub.leasePost(body);
  }
}
