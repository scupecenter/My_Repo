import { Body, Controller, Delete, Get, Header, Headers, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { ReportSignedEmbedService } from './report-signed-embed.service';

/**
 * C1-17 (migration 10324): view limit + optional password on signed embeds.
 * The management routes need a session; the database doors check the
 * creator (or a System Admin) and the settings doors check the System Admin
 * right. The public routes need NO session (@Public) and answer
 * Cache-Control: no-store + X-Robots-Tag: noindex, nofollow, exactly as the
 * spec requires for the embed page.
 */
@Controller('reports/signed-embeds')
export class ReportSignedEmbedController {
  constructor(private readonly svc: ReportSignedEmbedService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  /** Set (or rotate) the password: rotating invalidates the old one immediately. */
  @Post(':id/password')
  setPassword(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.setPassword(id, body);
  }

  @Delete(':id/password')
  removePassword(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.removePassword(id, body);
  }

  /** Set (or clear, with null) the view limit. */
  @Put(':id/limit')
  setLimit(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.setLimit(id, body);
  }

  @Post(':id/revoke')
  revoke(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.revoke(id, body);
  }
}

/** The public embed page: no session. The envelope first (no open counted), then the open with the password. */
@Controller('public/reports')
export class PublicReportEmbedController {
  constructor(private readonly svc: ReportSignedEmbedService) {}

  @Get(':token')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  meta(@Param('token') token: string) {
    return this.svc.meta(token);
  }

  @Post(':token/open')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  open(@Param('token') token: string, @Req() req: Request, @Body() body: unknown) {
    return this.svc.open(token, req.ip, body);
  }
}
