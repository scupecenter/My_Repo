import { ExportAction } from '../security/export-lock';
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExportSchedulesService } from './export-schedules.service';
import { DrillDownService } from './drill-down.service';
import { ReportLayoutService } from './report-layout.service';
import { MasterExportService } from './master-export.service';

/** Master-format export (contract 0.2.2, 0.2.3, 0.15.34): parts, start (202 job), the caller's exports, download. */
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: MasterExportService, private readonly schedules: ExportSchedulesService, private readonly drill: DrillDownService, private readonly layouts: ReportLayoutService) {}

  @Get('parts')
  parts(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.exports.parts(auth, q);
  }

  @ExportAction()
  @Post('master')
  @HttpCode(202)
  start(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.exports.start(auth, body, key, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
  }

  /** GET /exports/master: the caller's exports. Opening the first page also starts the caller's due scheduled exports (0.15.99, in the caller's own request). */
  @Get('master')
  async list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    if (typeof q.cursor !== 'string') await this.schedules.runDue(auth, (go) => { res.once('finish', go); });
    return this.exports.list(auth, q);
  }

  /** Scheduled Master exports of the caller (0.15.99): list, save (create or change), delete. Own items only. */
  @Get('schedules')
  listSchedules() {
    return this.schedules.list();
  }

  @Put('schedules')
  saveSchedule(@Body() body: unknown) {
    return this.schedules.save(body);
  }

  /** R1-4: drill down from a report row to its record (m-27, P1-8) — the caller's grants are re-checked on open. */
  @Get('drill/:kind/:id')
  drill(@Auth() auth: AuthContext, @Param('kind') kind: string, @Param('id') id: string) {
    return this.drill.drill(auth, kind, id);
  }

  /** R1-4: the caller's saved layout for a report (m-33..m-36). The key travels URL-encoded. */
  @Get('layouts/:report_key')
  layout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string) {
    return this.layouts.get(auth, reportKey);
  }

  @Put('layouts/:report_key')
  saveLayout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string, @Body() body: unknown) {
    return this.layouts.save(auth, reportKey, body);
  }

  @Delete('layouts/:report_key')
  deleteLayout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string) {
    return this.layouts.remove(auth, reportKey);
  }

  /** The system switch for unattended scheduled exports (0659): read by every signed-in user, changed by a System Admin (reason, If-Match). */
  @Get('unattended')
  async unattended(@Res({ passthrough: true }) res: Response) {
    const r = await this.schedules.unattendedSwitch();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('unattended')
  async setUnattended(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.schedules.setUnattendedSwitch(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Delete('schedules/:id')
  removeSchedule(@Param('id') id: string) {
    return this.schedules.remove(id);
  }

  @ExportAction()
  @Get('master/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.exports.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
