import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ExportAction } from '../security/export-lock';
import { ReportEmbedsService } from './report-embeds.service';

/**
 * Signed embeds for the executive portal (H-16, P1-12; contract 0.15.10144, migration 10144). The rule-3
 * replacement for the refused public link: an embed is a signed, revocable, expiring envelope for one saved-view
 * report, read-only and row-restricted per viewer. Opening needs a session; the data is the opener's own.
 */
@Controller()
export class ReportEmbedsController {
  constructor(private readonly embeds: ReportEmbedsService) {}

  /** My embeds (a System Admin sees all of them), for Settings > Reports > Signed embeds. */
  @Get('reports/embeds')
  @Header('Cache-Control', 'no-store')
  list() {
    return this.embeds.list();
  }

  /**
   * Creates an embed for one saved-view report. The token is shown once only in the answer, with the path;
   * it is never listed afterwards. Creation is an export action (the disable_export lock stops it) and
   * asserts the sharing lock.
   */
  @Post('reports/embeds')
  @ExportAction()
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.embeds.create(auth, body);
  }

  /** The creator (or a System Admin) revokes an embed; opening it afterwards answers 410. */
  @Post('reports/embeds/:id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.embeds.revoke(auth, id, body);
  }

  /**
   * The envelope of a signed embed (report + params + effective row scope); counts and audits the open.
   * The portal replays the export as the opener, so the opener sees only their own data. 404 unknown or
   * tampered, 410 expired / revoked / view cap reached / creator lost the report right.
   */
  @Get('embed/reports/:token')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  resolve(@Auth() auth: AuthContext, @Param('token') token: string, @Req() req: Request) {
    return this.embeds.resolve(auth, token, req);
  }
}
