import { Body, Controller, Get, Headers, Param, Post, Put, Query } from '@nestjs/common';
import { ReportLayoutTemplatesService } from './report-layout-templates.service';

/**
 * C1-15 (migration 10322): layout templates and print preview. The session
 * guard is global; the database doors check reports.edit (apply),
 * reports.manage_templates (shared templates) and the System Admin right
 * (settings, built-ins). Preview is read-only.
 */
@Controller('reports/layouts')
export class ReportLayoutTemplatesController {
  constructor(private readonly svc: ReportLayoutTemplatesService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  @Get('templates')
  listTemplates(@Query('include_archived') includeArchived?: string) {
    return this.svc.listTemplates(includeArchived === 'true');
  }

  /** The A4 print preview (read-only): header/logo, footer, page numbers, overflow warnings. */
  @Post('print-preview')
  printPreview(@Body() body: unknown) {
    return this.svc.printPreview(body);
  }

  @Post('templates/:key')
  saveTemplate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.saveTemplate(key, body);
  }

  @Post('templates/:key/archive')
  archiveTemplate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.archiveTemplate(key, body);
  }

  @Get(':reportKey')
  getChoice(@Param('reportKey') reportKey: string) {
    return this.svc.getChoice(reportKey);
  }

  @Post(':reportKey/apply')
  apply(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.svc.apply(reportKey, body);
  }
}
