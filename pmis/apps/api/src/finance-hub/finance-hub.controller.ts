import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put } from '@nestjs/common';
import { FinanceControlsService } from './finance-controls.service';
import { FinanceHubService } from './finance-hub.service';
import { PaymentGuardService } from './payment-guard.service';

/** The Finance hub landing page: read-only summary cards over the financial_advances and invoices registers. Read only. */
@Controller('finance-hub')
export class FinanceHubController {
  constructor(private readonly hub: FinanceHubService, private readonly controls: FinanceControlsService, private readonly guard: PaymentGuardService) {}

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

  /** SEC-VIDEO14-P4: the dedicated payment-guard Settings (finance.payment_guard registry key). */
  @Get('payment-guard/settings')
  paymentGuardSettings() {
    return this.guard.getSettings();
  }

  @Put('payment-guard/settings')
  putPaymentGuardSettings(@Body() body: unknown, @Headers('if-match') ifMatch?: string) {
    return this.guard.putSettings(body, ifMatch);
  }

  @Get('payment-guard/settings/restore-preview')
  paymentGuardRestorePreview() {
    return this.guard.restorePreview();
  }

  @Post('payment-guard/settings/restore-defaults') @HttpCode(200)
  restorePaymentGuardDefaults(@Body() body: unknown, @Headers('if-match') ifMatch?: string) {
    return this.guard.restoreDefaults(body, ifMatch);
  }

  /** Dual-approval payment exceptions: list, request, approve (distinct qualified approvers, recorded reason). */
  @Get('payment-guard/exceptions')
  paymentGuardExceptions() {
    return this.guard.listExceptions();
  }

  @Post('payment-guard/exceptions') @HttpCode(201)
  requestPaymentGuardException(@Body() body: unknown) {
    return this.guard.requestException(body);
  }

  @Post('payment-guard/exceptions/:id/approval') @HttpCode(200)
  approvePaymentGuardException(@Param('id') id: string, @Body() body: unknown) {
    return this.guard.approveException(id, body);
  }

  @Post('payment-guard/exceptions/:id/revocation') @HttpCode(200)
  revokePaymentGuardException(@Param('id') id: string, @Body() body: unknown) {
    return this.guard.revokeException(id, body);
  }
}
