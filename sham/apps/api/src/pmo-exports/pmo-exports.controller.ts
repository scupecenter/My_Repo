import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExportAction } from '../security/export-lock';
import { PmoExportsService } from './pmo-exports.service';

/** PMO-10 export kinds (10900): the site package and bulk kinds of the one export door; these legacy routes delegate to the same package builder the door dispatches to. One package per site in the requested format, and many sites at once in a zip. */
@Controller()
export class PmoExportsController {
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

  /** POST /pmo/exports/site-package: one site, one package (pdf, xlsx, docx or png). A file out of the system, so the export lock applies. */
  @ExportAction()
  @Post('pmo/exports/site-package')
  @HttpCode(202)
  startSitePackage(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.svc.startSitePackage(auth, body, key, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
  }

  /** POST /pmo/exports/bulk: many sites at once, one package per site in a zip. A file out of the system, so the export lock applies. */
  @ExportAction()
  @Post('pmo/exports/bulk')
  @HttpCode(202)
  startBulk(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.svc.startBulk(auth, body, key, (go) => {
      res.once('finish', go);
    });
  }

  /** GET /pmo/exports: the caller's own PMO exports, newest first. */
  @Get('pmo/exports')
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  /** GET /pmo/exports/{id}/download: the requester's own finished file only. A file out of the system, so the export lock applies. */
  @ExportAction()
  @Get('pmo/exports/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
