import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ReportContactsService } from './report-contacts.service';

/** m166 (migration 1113): reports to company contacts. See docs/plans/specs/m166-reports-to-company-contacts.md. */
@Controller()
export class ReportContactsController {
  constructor(private readonly svc: ReportContactsService) {}

  @Get('settings/report-contacts')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/report-contacts')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('reports/company-contacts/options')
  options(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.options(auth, q);
  }

  @Post('reports/company-contacts/preview')
  @HttpCode(200)
  preview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.preview(auth, body);
  }

  @Post('reports/company-contacts/send')
  @HttpCode(200)
  send(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.send(auth, body);
  }

  @Post('reports/company-contacts/preview-file')
  @HttpCode(200)
  async previewFile(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const f = await this.svc.previewFile(auth, body);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${f.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.buffer);
  }
}
