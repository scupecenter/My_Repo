import { Body, Controller, Delete, Get, Headers, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { ReportDesignerService } from './report-designer.service';

/**
 * Report layout designer as a settings panel (C1-5, migration 10280). No drag-and-drop: the panel edits a list of
 * elements placed by numbered grid rows and columns, with up/down buttons and a keyboard alternative for every move.
 */
@Controller('reports/designer')
export class ReportDesignerController {
  constructor(private readonly designer: ReportDesignerService) {}

  /** GET /reports/designer/settings: the designer switch, the roles it is enabled for, the templates. */
  @Get('settings')
  settings() {
    return this.designer.settings();
  }

  /** PUT /reports/designer/settings: the System Admin switch (reason, If-Match, audited). */
  @Put('settings')
  async setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.designer.setSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  /** GET /reports/designer/:reportKey: the shared default and the caller's own design for one report. */
  @Get(':reportKey')
  get(@Param('reportKey') reportKey: string) {
    return this.designer.get(reportKey);
  }

  /** PUT /reports/designer/:reportKey: save the caller's own design, or the shared default (System Admin only). */
  @Put(':reportKey')
  save(@Param('reportKey') reportKey: string, @Body() body: unknown) {
    return this.designer.save(reportKey, body);
  }

  /** DELETE /reports/designer/:reportKey: delete the caller's own design, or the shared default (System Admin only). */
  @Delete(':reportKey')
  remove(@Param('reportKey') reportKey: string, @Query('shared') shared: string | undefined) {
    return this.designer.remove(reportKey, shared === 'true');
  }
}
