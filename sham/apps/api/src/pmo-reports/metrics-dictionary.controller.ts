import { Body, Controller, Delete, Get, Headers, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import type { Query as PmoQuery } from '../common/query';
import { MetricsDictionaryService } from './metrics-dictionary.service';

/** PMO reports (contract 0.15.9649, migration 9649): the metrics dictionary, one metric's value and drill-down, the portfolio aggregation and the report settings. */
@Controller('pmo-reports')
export class MetricsDictionaryController {
  constructor(private readonly svc: MetricsDictionaryService) {}

  @Get('metrics')
  async dictionary(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.dictionary();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('metrics/:key')
  metric(@Param('key') key: string) {
    return this.svc.metric(key);
  }

  @Put('metrics/:key')
  async saveMetric(@Auth() auth: AuthContext, @Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveMetric(auth, ifMatch, key, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Delete('metrics/:key')
  async deleteMetric(@Auth() auth: AuthContext, @Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Query('reason') reason: string | undefined, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.deleteMetric(auth, ifMatch, key, reason);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('metrics/:key/value')
  value(@Param('key') key: string, @Query() q: PmoQuery) {
    return this.svc.value(key, q);
  }

  @Get('metrics/:key/drill')
  drill(@Param('key') key: string, @Query() q: PmoQuery) {
    return this.svc.drill(key, q);
  }

  @Get('portfolio')
  portfolio(@Query() q: PmoQuery) {
    return this.svc.portfolio(q);
  }

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings')
  async saveSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }
}
