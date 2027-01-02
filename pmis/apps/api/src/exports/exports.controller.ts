import { afterFinish } from '../common/after-finish';
import { ExportAction } from '../security/export-lock';
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExportSchedulesService } from './export-schedules.service';
import { DrillDownService } from './drill-down.service';
import { ReportLayoutService } from './report-layout.service';
import { ReportExternalSourceService } from './report-external-source.service';
import { MasterExportService } from './master-export.service';

/** Master-format export (contract 0.2.2, 0.2.3, 0.15.34): parts, start (202 job), the caller's exports, download. */
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: MasterExportService, private readonly schedules: ExportSchedulesService, private readonly drillSvc: DrillDownService, private readonly layouts: ReportLayoutService, private readonly externalSources: ReportExternalSourceService) {}

  @Get('parts')
  parts(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.exports.parts(auth, q);
  }

  @ExportAction()
  @Post('master')
  @HttpCode(202)
  start(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.exports.start(auth, body, key, afterFinish(res));
  }

  /** GET /exports/master: the caller's exports. Opening the first page also starts the caller's due scheduled exports (0.15.99, in the caller's own request). */
  @Get('master')
  async list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    if (typeof q.cursor !== 'string') await this.schedules.runDue(auth, afterFinish(res));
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
    return this.drillSvc.drill(auth, kind, id);
  }

  /** R1-4: the caller's saved layout for a report (m-33..m-36). The key travels URL-encoded. */
  @Get('layouts/by-key/:report_key')
  layout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string) {
    return this.layouts.get(auth, reportKey);
  }

  @Put('layouts/by-key/:report_key')
  saveLayout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string, @Body() body: unknown) {
    return this.layouts.save(auth, reportKey, body);
  }

  @Delete('layouts/by-key/:report_key')
  deleteLayout(@Auth() auth: AuthContext, @Param('report_key') reportKey: string) {
    return this.layouts.remove(auth, reportKey);
  }

  /** DIRECT-ACT-47 (10102): external data sources for the Report Center dashboards. Admin settings list (secret-free). */
  @Get('external-sources')
  listExternalSources() {
    return this.externalSources.list();
  }

  /** Enabled sources inside the caller's scope, for the dashboard cards. */
  @Get('external-sources/visible')
  visibleExternalSources(@Auth() auth: AuthContext) {
    return this.externalSources.visible(auth);
  }

  /** Create or update one source from the screen: scope, https link, sealed secret, activate/deactivate. */
  @Put('external-sources')
  saveExternalSource(@Body() body: unknown) {
    return this.externalSources.save(body);
  }

  /** One connection test before relying on the source; outcome recorded. */
  @Post('external-sources/:id/test')
  @HttpCode(200)
  testExternalSource(@Param('id') id: string, @Body() body: unknown) {
    return this.externalSources.test(id, body);
  }

  /** The live dashboard read; a deactivated or out-of-scope source never leaks. */
  @Get('external-sources/:id/read')
  readExternalSource(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.externalSources.read(auth, id);
  }

  /** Audited delete; the sealed secret is wiped with the row. */
  @Delete('external-sources/:id')
  removeExternalSource(@Param('id') id: string, @Body() body: unknown) {
    return this.externalSources.remove(id, body);
  }

  /** FT-16 (migration 4251): who else a finished schedule is delivered to (e-mail + push). Own schedules only. */
  @Get('schedules/:id/delivery')
  getDelivery(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.schedules.getDelivery(auth, id);
  }

  @Put('schedules/:id/delivery')
  saveDelivery(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.schedules.saveDelivery(auth, id, body);
  }

  /** DIRECT-ACT-46 (9994): delete delivery settings, results log, scoped candidates, real test delivery. */
  @Delete('schedules/:id/delivery')
  deleteDelivery(@Param('id') id: string) {
    return this.schedules.deleteDelivery(id);
  }

  @Get('schedules/:id/delivery/log')
  deliveryLog(@Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.schedules.deliveryLog(id, q);
  }

  @Get('schedules/:id/delivery/candidates')
  deliveryCandidates(@Param('id') id: string, @Query('q') q?: string) {
    return this.schedules.deliveryCandidates(id, q);
  }

  @ExportAction()
  @Post('schedules/:id/delivery/test-send')
  @HttpCode(202)
  testDelivery(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.schedules.testDelivery(auth, id, body, (go) => { res.once('finish', go); });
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

  /** R1-3: test-send a schedule draft before saving it (m-18) — starts the export now, saves and marks nothing. */
  @ExportAction()
  @Post('schedules/test-send')
  @HttpCode(202)
  testSend(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.schedules.testSend(auth, body, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
  }

  /** R1-3: transfer a schedule to a new owner (m-24). */
  @Post('schedules/:id/transfer')
  @HttpCode(200)
  transferSchedule(@Param('id') id: string, @Body() body: unknown) {
    return this.schedules.transfer(id, body);
  }

  @Delete('schedules/:id')
  removeSchedule(@Param('id') id: string) {
    return this.schedules.remove(id);
  }

  /** Scheduling calendar (11712): occurrences, load, weekend flags and conflicts over a window. */
  @Get('schedules/calendar')
  calendar(@Query('from') from?: string, @Query('to') to?: string) {
    return this.schedules.calendar(from, to);
  }

  /** Calendar and subscription settings (11712). */
  @Get('calendar/settings')
  calendarSettings() { return this.schedules.calendarSettings(); }

  @Put('calendar/settings')
  saveCalendarSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.schedules.saveCalendarSettings(ifMatch, body);
  }

  /** Delivery subscriptions (11712): own cadence, format, channel, digest and saved layout. */
  @Get('subscriptions')
  listSubscriptions() { return this.schedules.listSubscriptions(); }

  @Put('subscriptions')
  saveSubscription(@Body() body: unknown) { return this.schedules.saveSubscription(body); }

  @Delete('subscriptions/:id')
  @HttpCode(204)
  async removeSubscription(@Param('id') id: string): Promise<void> {
    await this.schedules.removeSubscription(id);
  }

  @ExportAction()
  @Get('master/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.exports.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}
