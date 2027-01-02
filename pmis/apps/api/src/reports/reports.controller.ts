import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ReportAdvancedService } from './report-advanced.service';
import { ReportDesignsService } from './report-designs.service';
import { ReportsService } from './reports.service';
import { ReportCustomService } from './report-custom.service';

/**
 * Report Center (contract 0.15.10810): the ready report library and a run, plus saved designs. Reads only through the register screens' own read path,
 * except the designs, which store options only (no figures) and are private or shared read only.
 * `GET /reports/ready` is the ready-report catalogue: `GET /reports/library` already belongs to the report library organisation (folders and tags),
 * so the ready reports live under their own path and the two never collide.
 */
import { PdfService } from '../pdf/pdf.service';
import { ExportAction } from '../security/export-lock';
import { reportHtml, reportWordDoc } from './report-html';
import { reportXlsx } from './report-xlsx';
import { ReportSchedulesService } from './report-schedules.service';
import { ReportsService, type UploadedBlob } from './reports.service';

const fileUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 + 1024, files: 1, fields: 4, parts: 6 } });

/** Report Center (contract 0.15.598): the ready report library and a run. Reads only, through the register screens' own read path. */
@Controller()
export class ReportsController {
  constructor(private readonly svc: ReportsService, private readonly designs: ReportDesignsService, private readonly advanced: ReportAdvancedService, private readonly custom: ReportCustomService) {}
  constructor(private readonly svc: ReportsService, private readonly pdf: PdfService, private readonly schedules: ReportSchedulesService, private readonly designs: ReportDesignsService) {}

  /** Settings > Reports: logo, header, formats per role, row limit, hidden reports, log retention (a reason and If-Match to change; audited). */
  @Get('settings/reports')
  async getConfig(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getConfig();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('reports/ready')
  library() {
    return this.svc.library();
  }

  /** Admin catalogue (11010): add, enable, disable and remove catalogue entries over the same report_key. Off by default. */
  @Get('reports/catalogue')
  catalogue() { return this.svc.catalogueList(); }

  @Put('reports/catalogue')
  catalogueSave(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.catalogueSave(auth, body); }

  @Delete('reports/catalogue/:key')
  @HttpCode(204)
  async catalogueRemove(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown): Promise<void> {
    await this.svc.catalogueRemove(auth, key, body);
  }

  /** Board pack settings (11619): assembled sections over the catalogue, off by default. */
  @Get('reports/board-pack/settings')
  boardPackSettings() { return this.svc.boardPackSettingsState(); }

  @Put('reports/board-pack/settings')
  saveBoardPackSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveBoardPackSettings(auth, ifMatch, body);
  }

  /** PMI/PRINCE2 reporting (12111): official templates, exception/checkpoint, sustainability. Off by default. */
  @Get('reports/pmi/settings')
  pmiSettings() { return this.svc.pmiSettingsState(); }

  @Put('reports/pmi/settings')
  savePmiSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.savePmiSettings(auth, ifMatch, body);
  }

  @Post('reports/pmi/assemble')
  @HttpCode(200)
  assemblePmi(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.assemblePmiReport(auth, body);
  }

  @Post('reports/ready/:key/run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
  /** Saved designs of a report (R3): the caller's own and the shared ones of other people. Options only, no figures. */
  @Get('reports/designs')
  listDesigns(@Query('report_key') key?: string) {
    return this.designs.list(key);
  }

  @Put('reports/designs')
  saveDesign(@Body() body: unknown) {
    return this.designs.save(body);

  @Delete('reports/designs/:id')
  @HttpCode(204)
  async removeDesign(@Param('id') id: string): Promise<void> {
    await this.designs.remove(id);

  @Get('reports/deliveries')
  deliveries(@Query('limit') limit?: string) {
    return this.svc.deliveries(limit ? Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200) : undefined);
  }

  /** Saved designs of a report: the caller's own and the shared ones of other people. Options only, no figures. */
  @Get('reports/designs')
  listDesigns(@Query('report_key') key?: string) {
    return this.designs.list(key);
  }

  /** One click (10980): report/template from a saved view; off by default in Settings. */
  @Post('reports/designs/from-view')
  @HttpCode(200)
  designFromView(@Body() body: unknown) {
    return this.designs.fromView(body);
  }

  @Put('reports/designs')
  saveDesign(@Body() body: unknown) {
    return this.designs.save(body);
  }

  /** Advanced settings (11710): calculated fields, comparison, packs, layout consistency, performance. */
  @Get('reports/advanced/settings')
  advancedSettings() { return this.advanced.settings(); }

  @Put('reports/advanced/settings')
  saveAdvancedSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.advanced.saveSettings(ifMatch, body);
  }

  /** Compare two runs of one report (11710): added, removed and changed rows with totals and group deltas. */
  @Post('reports/ready/:key/compare')
  @HttpCode(200)
  compare(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.advanced.compare(auth, key, body);
  }

  /** Custom packs (11710): ordered sections over ready reports, private or shared read only, no figures stored. */
  @Get('reports/packs')
  listPacks() { return this.advanced.listPacks(); }

  @Put('reports/packs')
  savePack(@Body() body: unknown) { return this.advanced.savePack(body); }

  @Delete('reports/packs/:id')
  @HttpCode(204)
  async removePack(@Param('id') id: string): Promise<void> { await this.advanced.removePack(id); }

  @Post('reports/packs/:id/run')
  @HttpCode(200)
  runPack(@Auth() auth: AuthContext, @Param('id') id: string) { return this.advanced.runPack(auth, id); }

  /** Performance analytics (11710, settings editors): runs, duration, failures, slow and unused reports. */
  @Get('reports/performance')
  performance(@Query('days') days?: string) { return this.advanced.performance(days); }

  /** Cross-format consistency (8427): screen/print/PDF/XLSX/CSV/schedule from one rendering model. */
  @Post('reports/ready/:key/consistency-check')
  @HttpCode(200)
  consistencyCheck(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.advanced.consistencyCheck(auth, key, body);
  @Post('reports/:key/run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
  }

  /** Per-run quality history (8425, settings editors). */
  @Get('reports/quality')
  quality(@Query('days') days?: string) { return this.advanced.quality(days); }

  /** Invalidate materialized report snapshots (8426, settings editors). */
  @Post('reports/cache/invalidate')
  @HttpCode(200)
  invalidateCache(@Body() body: unknown) { return this.advanced.invalidateCache(body); }

  @Delete('reports/designs/:id')
  @HttpCode(204)
  async removeDesign(@Param('id') id: string): Promise<void> {
    await this.designs.remove(id);
  }

  /** Customized Reports (11720): preview with executed plan, citations, QC, narrative. */
  @Post('reports/custom/preview') @HttpCode(200)
  customPreview(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.preview(auth, body); }
  /** One Ask round over one draft definition by reference+version: the shared
   * Ask answers, the same draft is patched and re-previewed; no publish. */
  @Post('reports/custom/ask-draft') @HttpCode(200)
  customAskDraft(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.askDraft(auth, body); }
  @Post('reports/custom/plan') @HttpCode(200)
  customPlan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.plan(auth, body); }
  @Post('reports/custom/drill') @HttpCode(200)
  customDrill(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.drill(auth, body); }
  @Get('reports/custom/settings')
  customSettings() { return this.custom.settings(); }
  @Put('reports/custom/settings')
  saveCustomSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) { return this.custom.saveSettings(ifMatch, body); }
  /** Ask presence in Report Center/tables/reports: visible, scoped, non-blocking. */
  @Get('reports/ask-presence')
  askPresence(@Auth() auth: AuthContext, @Query('surface') surface?: string, @Query('form_factor') formFactor?: string) {
    return this.custom.askPresence(auth, surface ?? 'report_center', formFactor);
  @Get('reports/custom')
  listCustom(@Auth() auth: AuthContext) { return this.custom.list(auth); }
  @Put('reports/custom')
  saveCustom(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.save(auth, body); }
  @Post('reports/custom/:id/publish') @HttpCode(200)
  publishCustom(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.custom.publish(auth, id, body); }
  @Get('reports/custom/:id/versions')
  customVersions(@Auth() auth: AuthContext, @Param('id') id: string) { return this.custom.versions(auth, id); }
  @Get('reports/custom/:id/diff')
  customDiff(@Auth() auth: AuthContext, @Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) { return this.custom.diff(auth, id, Number(from ?? 1), Number(to ?? 2)); }
  @Post('reports/custom/:id/rollback') @HttpCode(200)
  rollbackCustom(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.custom.rollback(auth, id, body); }
  @Put('reports/custom/:id/schedule')
  scheduleCustom(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.custom.schedule(auth, id, body); }
  @Post('reports/custom/:id/snapshot') @HttpCode(200)
  snapshotCustom(@Auth() auth: AuthContext, @Param('id') id: string) { return this.custom.snapshot(auth, id); }
  @Post('reports/custom/export') @HttpCode(200)
  exportCustom(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.exportReport(auth, body); }
  @Delete('reports/custom/:id') @HttpCode(204)
  async removeCustom(@Auth() auth: AuthContext, @Param('id') id: string): Promise<void> { await this.custom.remove(auth, id); }
  /** Data-change proposals (11720): propose and approve are separate permissions. */
  @Get('reports/data-changes')
  listDataChanges(@Auth() auth: AuthContext) { return this.custom.listDataChanges(auth); }
  @Post('reports/data-changes') @HttpCode(200)
  proposeDataChange(@Auth() auth: AuthContext, @Body() body: unknown) { return this.custom.proposeDataChange(auth, body); }
  @Post('reports/data-changes/:id/decide') @HttpCode(200)
  decideDataChange(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.custom.decideDataChange(auth, id, body); }
  @Post('reports/:key/pdf')
  @HttpCode(200)
  async pdfOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('pdf');
    const run = await this.svc.run(auth, key, body);
    const buf = await this.pdf.renderHtml(reportHtml(run, await this.svc.logoDataUri(run)), { orientation: 'landscape', title: run.title_en });
    downloadHeaders(res, { name: `${run.key}-${run.as_of.slice(0, 10)}.pdf`, contentType: 'application/pdf' });
    return new StreamableFile(buf);
  /** The report as an Excel workbook (rows sheet and groups sheet). Follows the csv format setting. A file out of the system, so the export lock applies. */
  @ExportAction()
  @Post('reports/:key/xlsx')
  async xlsxOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    await this.svc.requireFormat('csv');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.xlsx"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(await reportXlsx(run));

  /** The report as a Word document. Follows the pdf format setting. Export lock applies. */
  @Post('reports/:key/docx')
  async docOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    res.setHeader('Content-Type', 'application/msword');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.doc"`);
    return new StreamableFile(Buffer.from(reportWordDoc(run, await this.svc.logoDataUri(run)), 'utf8'));

  /** The report as a PNG picture made by the PDF engine. Follows the pdf format setting. Export lock applies. */
  @Post('reports/:key/png')
  async pngOf(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const buf = await this.pdf.renderPng(reportHtml(run, await this.svc.logoDataUri(run)), { title: run.title_en, height: 600 + run.rows.length * 22 });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${run.key}-${run.as_of.slice(0, 10)}.png"`);
}
