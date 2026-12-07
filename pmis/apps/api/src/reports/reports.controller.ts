import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { PdfService } from '../pdf/pdf.service';
import { ExportAction } from '../security/export-lock';
import { reportHtml, reportWordDoc } from './report-html';
import { reportXlsx } from './report-xlsx';
import { ReportDesignsService } from './report-designs.service';
import { ReportSchedulesService } from './report-schedules.service';
import { ReportsService, type UploadedBlob } from './reports.service';

const fileUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 + 1024, files: 1, fields: 4, parts: 6 } });

/** Report Center (contract 0.15.598): the ready report library and a run. Reads only, through the register screens' own read path. */
@Controller()
export class ReportsController {
  constructor(private readonly svc: ReportsService, private readonly pdf: PdfService, private readonly schedules: ReportSchedulesService, private readonly designs: ReportDesignsService) {}

  /** Settings > Reports: logo, header, formats per role, row limit, hidden reports, log retention (a reason and If-Match to change; audited). */
  @Get('settings/reports')
  async getConfig(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getConfig();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/reports')
  async putConfig(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putConfig(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** The switch "send to company contacts" (8627). OFF by default; a System Admin turns it ON with a reason. Nothing external is sent while it is OFF. */
  @Get('settings/reports/company-contacts')
  async getCompanyContacts(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getCompanyContactsSwitch();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/reports/company-contacts')
  async putCompanyContacts(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putCompanyContactsSwitch(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('reports/library')
  library() {
    return this.svc.library();
  }

  /** Schedules of reports to system users (step 4b); they run from the hourly job while the unattended switch is on. */
  @Get('reports/schedules')
  listSchedules() {
    return this.schedules.list();
  }

  @Put('reports/schedules')
  saveSchedule(@Body() body: unknown) {
    return this.schedules.save(body);
  }

  @Delete('reports/schedules/:id')
  @HttpCode(204)
  async removeSchedule(@Param('id') id: string): Promise<void> {
    await this.schedules.remove(id);
  }

  /** Saved designs of a report (R3): the caller's own and the shared ones of other people. Options only, no figures. */
  @Get('reports/designs')
  listDesigns(@Query('report_key') key?: string) {
    return this.designs.list(key);
  }

  @Put('reports/designs')
  saveDesign(@Body() body: unknown) {
    return this.designs.save(body);
  }

  @Delete('reports/designs/:id')
  @HttpCode(204)
  async removeDesign(@Param('id') id: string): Promise<void> {
    await this.designs.remove(id);
  }

  @Get('reports/deliveries')
  deliveries(@Query('limit') limit?: string) {
    return this.svc.deliveries(limit ? Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200) : undefined);
  }

  @Get('reports/deliveries/:id/snapshot')
  snapshot(@Param('id') id: string) {
    return this.svc.snapshot(id);
  }

  /** Send by email to system users (step 4a): saves a snapshot, logs each recipient, queues a text mail with a link and no data. */
  @Post('reports/:key/send')
  send(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.send(auth, key, body);
  }

  /** What the send form offers for one company: the contacts, and the forms and file options the Settings allow (8630). */
  @Get('reports/company-contacts/options')
  companyContactOptions(@Query() q: Record<string, unknown>) {
    return this.svc.companyContactOptions(q);
  }

  /**
   * A notice to the saved contacts of a company (8627), as text, the report as a PDF, or a file the sender uploads (8630). Refuses while the switch in Settings > Data > Reports is OFF;
   * a file-out action, so the export lock applies. A file goes as multipart: one field `payload` (the JSON body as text) and the field `file`.
   */
  @ExportAction()
  @Post('reports/:key/send-contacts')
  @UseInterceptors(fileUpload())
  sendContacts(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @UploadedFile() file?: UploadedBlob) {
    return this.svc.sendToContacts(auth, key, body, file);
  }

  /** The exact subject, text, addresses and file a send to contacts would use. Sends and saves nothing. */
  @HttpCode(200)
  @Post('reports/:key/send-contacts/preview')
  @UseInterceptors(fileUpload())
  previewContacts(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @UploadedFile() file?: UploadedBlob) {
    return this.svc.previewContacts(auth, key, body, file);
  }

  /** The generated PDF a send to contacts would attach, for the preview. Sends nothing. */
  @ExportAction()
  @HttpCode(200)
  @Post('reports/:key/send-contacts/preview-file')
  async previewContactsFile(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const f = await this.svc.previewContactsFile(auth, key, body);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.buffer);
  }

  @Post('reports/:key/run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
  }

  /** The report as an A4 PDF made by the PDF engine (Chromium on the server). A file out of the system, so the admin export lock applies. */
  @ExportAction()
  @Post('reports/:key/pdf')
  @HttpCode(200)
  async pdfOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('pdf');
    const run = await this.svc.run(auth, key, body);
    const buf = await this.pdf.renderHtml(reportHtml(run, await this.svc.logoDataUri(run)), { orientation: 'landscape', title: run.title_en });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buf);
  }
  /** The report as an Excel workbook (rows sheet and groups sheet). Follows the csv format setting. A file out of the system, so the export lock applies. */
  @ExportAction()
  @Post('reports/:key/xlsx')
  async xlsxOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('csv');
    const run = await this.svc.run(auth, key, body);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(await reportXlsx(run));
  }

  /** The report as a Word document. Follows the pdf format setting. Export lock applies. */
  @ExportAction()
  @Post('reports/:key/docx')
  async docOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('pdf');
    const run = await this.svc.run(auth, key, body);
    res.setHeader('Content-Type', 'application/msword');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.doc"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(Buffer.from(reportWordDoc(run, await this.svc.logoDataUri(run)), 'utf8'));
  }

  /** The report as a PNG picture made by the PDF engine. Follows the pdf format setting. Export lock applies. */
  @ExportAction()
  @Post('reports/:key/png')
  async pngOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('pdf');
    const run = await this.svc.run(auth, key, body);
    const buf = await this.pdf.renderPng(reportHtml(run, await this.svc.logoDataUri(run)), { title: run.title_en, height: 600 + run.rows.length * 22 });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.png"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(buf);
  }
}
