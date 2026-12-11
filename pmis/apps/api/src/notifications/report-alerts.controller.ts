import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query, Res, Sse } from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { etagHeader } from '../common/etag';
import { ReportAlertsService } from './report-alerts.service';

/** Instant (event-driven) report alerts (C1-6, migration 10281). */
@Controller('reports/alerts')
export class ReportAlertsController {
  constructor(private readonly alerts: ReportAlertsService) {}

  @Get('settings')
  settings() {
    return this.alerts.settings();
  }

  @Put('settings')
  async setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.alerts.setSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  /** The live strip: the open instant hits (keys and states only), refreshed every 30 seconds. */
  @Sse('stream')
  stream(): Observable<{ data: unknown }> {
    return this.alerts.stream();
  }

  @Get('open')
  open() {
    return this.alerts.open();
  }

  @Get('hits')
  hits(@Query('reportKey') reportKey: string, @Query('limit') limit: string | undefined) {
    return this.alerts.hits(reportKey, limit === undefined ? 50 : Number(limit));
  }

  @Post(':alertKey/evaluate')
  evaluate(@Param('alertKey') alertKey: string, @Body() body: unknown) {
    return this.alerts.evaluate(alertKey, body);
  }

  @Post(':alertKey/mute')
  mute(@Param('alertKey') alertKey: string, @Body() body: unknown) {
    return this.alerts.mute(alertKey, body);
  }

  @Post(':alertKey/subscribe')
  subscribe(@Param('alertKey') alertKey: string, @Body() body: { report_key: string }) {
    return this.alerts.subscribe(alertKey, body.report_key);
  }

  @Delete(':alertKey/subscribe')
  unsubscribe(@Param('alertKey') alertKey: string) {
    return this.alerts.unsubscribe(alertKey);
  }
}
