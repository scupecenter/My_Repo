import { Controller, Get, Header, Param } from '@nestjs/common';
import { DashboardSiteHealthService } from './dashboard-site-health.service';

/** The health score of one site for the chip on the Site page (contract tag `dashboard`, R2-15). */
@Controller()
export class DashboardSiteHealthController {
  constructor(private readonly svc: DashboardSiteHealthService) {}

  @Get('dashboard/site-health/:site_id')
  @Header('Cache-Control', 'no-store')
  siteHealth(@Param('site_id') siteId: string) {
    return this.svc.get(siteId);
  }
}
