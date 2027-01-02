import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { PmoExportsService } from '../pmo-exports/pmo-exports.service';

/** PMO-10 export kinds (10900): the site package and bulk kinds of the one export door; these legacy routes delegate to the same package builder the door dispatches to. One package per site in the requested format, and many sites at once in a zip. */
@Controller()
export class PmoExportsSettingsController {
  constructor(private readonly svc: PmoExportsService) {}

  /** Settings > PMO exports: the export formats and rules (migration 9630). Read by every signed-in user. */
  @Get('settings/pmo-exports')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** Settings > PMO exports: changed by a System Admin (reason, If-Match). */
  @Put('settings/pmo-exports')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** POST /settings/pmo-exports/pdf-test: test the PDF engine activation before saving it (DIRECT-ACT-48). Admin only, saves nothing. */
  @Post('settings/pmo-exports/pdf-test')
  @HttpCode(200)
  testPdfEngine(@Body() body: unknown) {
    return this.svc.testPdfEngine(body);
  }

  /** DELETE /settings/pmo-exports/pdf-engine: clear the PDF engine activation (reason, If-Match, audited). */
  @Delete('settings/pmo-exports/pdf-engine')
  async clearPdfEngine(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.clearPdfEngine(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
