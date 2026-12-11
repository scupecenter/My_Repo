import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ReportContactNoticesService } from './report-contact-notices.service';

/** Company-contact notices (10120, R1-5, #852): send, opt-in, and the per-contact log. */
@Controller('reports/contact-notices')
export class ReportContactNoticesController {
  constructor(private readonly svc: ReportContactNoticesService) {}

  @Post('send')
  async send(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.send(auth, body);
  }

  @Post(':contactId/opt-in')
  async optIn(@Auth() auth: AuthContext, @Param('contactId') contactId: string, @Body() body: unknown) {
    return this.svc.optIn(auth, contactId, body);
  }

  @Get('deliveries/:id/contacts')
  async listNotices(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.listNotices(auth, id);
  }

  @Get('companies/:companyId/contacts')
  async listCompanyContacts(@Auth() auth: AuthContext, @Param('companyId') companyId: string) {
    return this.svc.listCompanyContacts(auth, companyId);
  }
}
