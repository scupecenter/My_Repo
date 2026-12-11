import { Body, Controller, Get, Headers, Param, Post, Put } from '@nestjs/common';
import { ReportContactNotifyService } from './report-contact-notify.service';

/**
 * C1-16 (migration 10323): sender summary + test send for company-contact
 * notifications. The session guard is global; the database doors check the
 * sender (or a System Admin), reports.notify_contacts for the test send,
 * and the reports.company_contacts switch for everything.
 */
@Controller('reports/contact-notify')
export class ReportContactNotifyController {
  constructor(private readonly svc: ReportContactNotifyService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  /** Send the real notice to one contact before the bulk send. */
  @Post(':reportKey/test-send')
  testSend(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.testSend(reportKey, body);
  }

  @Get('deliveries/:deliveryId/summary')
  summary(@Param('deliveryId') deliveryId: string) {
    return this.svc.summary(deliveryId);
  }

  @Post('deliveries/:deliveryId/summary/notify')
  notifySummary(@Param('deliveryId') deliveryId: string) {
    return this.svc.notifySummary(deliveryId);
  }

  @Get('deliveries/:deliveryId/failed')
  failed(@Param('deliveryId') deliveryId: string) {
    return this.svc.failed(deliveryId);
  }

  /** Re-queue mail to the failed contacts only. */
  @Post('deliveries/:deliveryId/retry-failed')
  retryFailed(@Param('deliveryId') deliveryId: string, @Body() body: unknown) {
    return this.svc.retryFailed(deliveryId, body);
  }
}
