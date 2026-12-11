import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../common/auth-context';
import { ReportSubscriptionsService } from './report-subscriptions.service';

/**
 * C1-12 (migration 10303): self-subscribe to a scheduled report; unsubscribe from the mail.
 *
 * The unsubscribe routes take no session: the signed link is the credential, and the
 * token is one-time with a 30-day expiry. They must stay public in the session guard:
 * add `/reports/unsubscribe/*` to the guard's public list (the same list that carries
 * `/ui/public/*` and `/scim/v2/*`) when this PR lands, or the link will answer 401.
 */
@Controller('reports')
export class ReportSubscriptionsController {
  constructor(private readonly subs: ReportSubscriptionsService) {}

  @Post('subscriptions')
  subscribe(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.subs.subscribe(auth, body);
  }

  @Get('subscriptions/mine')
  listMine(@Auth() auth: AuthContext) {
    return this.subs.listMine(auth);
  }

  @Post('subscriptions/:id/pause')
  pause(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.subs.setPaused(auth, id, { action: 'pause' });
  }

  @Post('subscriptions/:id/resume')
  resume(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.subs.setPaused(auth, id, { action: 'resume' });
  }

  @Delete('subscriptions/:id')
  unsubscribeMine(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.subs.unsubscribeMine(auth, id);
  }

  @Get('subscriptions/mail-footer')
  mailFooter(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.subs.mailFooter(auth, query);
  }

  @Get('unsubscribe/:token')
  publicUnsubscribeGet(@Param('token') token: string) {
    return this.subs.publicUnsubscribeGet(token);
  }

  @Post('unsubscribe/:token')
  publicUnsubscribe(@Param('token') token: string, @Body() body: unknown) {
    return this.subs.publicUnsubscribe(token, body);
  }
}
