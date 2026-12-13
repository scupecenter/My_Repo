import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ReportAdvancedService } from './report-advanced.service';
import { ReportDesignsService } from './report-designs.service';
import { ReportsService } from './reports.service';

/**
 * Report Center (contract 0.15.10810): the ready report library and a run, plus saved designs. Reads only through the register screens' own read path,
 * except the designs, which store options only (no figures) and are private or shared read only.
 * `GET /reports/ready` is the ready-report catalogue: `GET /reports/library` already belongs to the report library organisation (folders and tags),
 * so the ready reports live under their own path and the two never collide.
 */
@Controller()
export class ReportsController {
  constructor(private readonly svc: ReportsService, private readonly designs: ReportDesignsService, private readonly advanced: ReportAdvancedService) {}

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

  @Post('reports/ready/:key/run')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.run(auth, key, body);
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
}
