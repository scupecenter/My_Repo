import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { MailInboundService } from './mail-inbound.service';

/** Email-in addresses, admin Settings > Integrations (contract 0.15.4267, FT-15, migration 4267). */
@Controller('settings/integrations/mail-inbound')
export class MailInboundController {
  constructor(private readonly svc: MailInboundService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Post()
  @HttpCode(200)
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, undefined, body);
  }

  @Get('drafts')
  drafts(@Auth() auth: AuthContext, @Query('status') status?: string) {
    return this.svc.drafts(auth, status);
  }

  @Post('drafts/:id/review')
  @HttpCode(200)
  review(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.review(auth, id, body);
  }

  @Put(':id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(auth, id, body);
  }

  @Post(':id/delete')
  @HttpCode(200)
  remove(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.remove(auth, id, body);
  }

  @Get(':id/messages')
  messages(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.messages(auth, id);
  }
}

/** The receive endpoint the mail relay posts to: public, the per-address token in `X-Inbound-Token` is the credential. */
@Controller('mail/inbound')
export class MailInboundReceiveController {
  constructor(private readonly svc: MailInboundService) {}

  @Public()
  @Post(':localPart')
  @HttpCode(200)
  receive(@Req() req: Request, @Param('localPart') localPart: string, @Headers('x-inbound-token') token: string | undefined, @Body() body: unknown) {
    return this.svc.receive(localPart, token, body, req.ip ?? null);
  }
}
