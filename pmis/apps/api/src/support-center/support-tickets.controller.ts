import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SupportCenterService } from './support-center.service';

/** Support tickets (999684): draft->sent->acknowledged->in_progress->resolved->closed. */
@Controller()
export class SupportTicketsController {
  constructor(private readonly svc: SupportCenterService) {}

  @Get('support-center')
  state() { return this.svc.state(); }

  @Post('support-center/diagnostics/previews')
  @HttpCode(200)
  diagnosticsPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.diagnosticsPreview(auth, body);
  }

  @Post('support-tickets')
  @HttpCode(201)
  create(@Body() body: unknown) { return this.svc.create(body); }

  @Get('support-tickets')
  list(@Query() query: Record<string, unknown>) { return this.svc.list(query); }

  @Get('support-tickets/:id')
  get(@Param('id') id: string) { return this.svc.get(id); }

  @Post('support-tickets/:id/transitions')
  @HttpCode(200)
  transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('support-tickets/:id/attachments')
  @HttpCode(201)
  addAttachment(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.addAttachment(id, body);
  }

  @Post('support-tickets/:id/deliveries')
  @HttpCode(200)
  deliver(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.deliverById(auth, id);
  }
}
