import { Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { DataQualityService } from './data-quality.service';

/** Contract 0.15.538 (migration 0476): the read-only Data quality report and its settings. C5-8 (migration 10521) adds the trends settings, trend series, alerts and snapshot prune; C5-9 (migration 10522) adds the anomaly settings, list and acknowledge. */
@Controller()
export class DataQualityController {
  constructor(private readonly svc: DataQualityService) {}

  @Get('reports/data-quality')
  report(@Query() q: Record<string, unknown>) {
    return this.svc.report(q);
  }

  @Get('reports/data-quality/trend')
  trend(@Query() q: Record<string, unknown>) {
    return this.svc.trend(q);
  }

  @Get('reports/data-quality/trend.csv')
  async trendCsv(@Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<string> {
    const csv = await this.svc.trendCsv(q);
    downloadHeaders(res, { name: 'data-quality-trend.csv', contentType: 'text/csv; charset=utf-8' });
    return csv;
  }

  @Get('reports/data-quality/alerts')
  alerts(@Query() q: Record<string, unknown>) {
    return this.svc.alerts(q);
  }

  @Post('reports/data-quality/snapshots/prune')
  prune(@Auth() auth: AuthContext) {
    return this.svc.prune(auth);
  }

  @Get('reports/data-quality/anomalies')
  anomalies(@Query() q: Record<string, unknown>) {
    return this.svc.anomalies(q);
  }

  @Post('reports/data-quality/anomalies/:id/acknowledge')
  acknowledgeAnomaly(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.acknowledgeAnomaly(auth, id);
  }
}
