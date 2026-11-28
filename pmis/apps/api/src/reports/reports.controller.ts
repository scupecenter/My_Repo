import { Body, Controller, Get, Param, Post, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { PdfService } from '../pdf/pdf.service';
import { ExportAction } from '../security/export-lock';
import { reportHtml } from './report-html';
import { ReportsService } from './reports.service';

/** Report Center (contract 0.15.598): the ready report library and a run. Reads only, through the register screens' own read path. */
@Controller()
export class ReportsController {
  constructor(private readonly svc: ReportsService, private readonly pdf: PdfService) {}

  @Get('reports/library')
  library() {
    return this.svc.library();
  }

  @Post('reports/:key/run')
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
  }

  /** The report as an A4 PDF made by the PDF engine (Chromium on the server). A file out of the system, so the admin export lock applies. */
  @ExportAction()
  @Post('reports/:key/pdf')
  async pdfOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const run = await this.svc.run(auth, key, body);
    const buf = await this.pdf.renderHtml(reportHtml(run), { orientation: 'landscape', title: run.title_en });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buf);
  }
}
