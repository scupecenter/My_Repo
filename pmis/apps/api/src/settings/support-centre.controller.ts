import { Body, Controller, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SupportCentreService } from './support-centre.service';

/** Contract 0.15.9704 (migration 9704): Support Centre, tickets, break-glass. Ticket opening is role-gated in the database (403 otherwise). */
@Controller()
export class SupportCentreController {
  constructor(private readonly svc: SupportCentreService) {}

  @Get('support-centre/config')
  config(): Promise<Record<string, unknown>> { return this.svc.config_(); }

  @Get('settings/support-centre')
  adminSettings(): Promise<Record<string, unknown>> { return this.svc.adminSettings(); }

  @Put('settings/support-centre')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.saveSettings(auth, body); }

  @Post('support-centre/diagnostics/preview')
  @HttpCode(200)
  diagnosticsPreview(@Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.diagnosticsPreview(body); }

  @Get('support-centre/tickets')
  list(): Promise<Record<string, unknown>> { return this.svc.listTickets(); }

  @Post('support-centre/tickets')
  @HttpCode(201)
  create(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.createTicket(auth, body); }

  @Get('support-centre/tickets/:id')
  get(@Param('id') id: string): Promise<Record<string, unknown>> { return this.svc.getTicket(id); }

  @Post('support-centre/tickets/:id/attachments')
  @HttpCode(201)
  attach(@Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.attach(id, body); }

  @Post('support-centre/tickets/:id/send')
  @HttpCode(200)
  send(@Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.send(id, body); }

  @Post('support-centre/tickets/:id/transition')
  @HttpCode(200)
  transition(@Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.transition(id, body); }

  @Get('support-centre/tickets/:id/file')
  async file(@Param('id') id: string, @Res() res: Response): Promise<void> {
    const f = await this.svc.ticketFile(id);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.send(f.content);
  }

  @Post('support-access/break-glass')
  @HttpCode(201)
  breakGlass(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.breakGlass(auth, body); }
}
