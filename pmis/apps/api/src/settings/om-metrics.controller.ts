import {
  Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { OmMetricsService } from '../om/om-metrics.service';

/** O&M metrics (202612311202, PR6): Uptime/MTTR/MTBF/SLA/DLP aging reports. Off by default. */
@Controller()
export class OmMetricsController {
  constructor(private readonly svc: OmMetricsService) {}

  @Get('settings/om-metrics')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings/om-metrics')
  async putSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get('om/metrics')
  report(@Query() query: unknown) {
    return this.svc.report(query);
  }

  @Post('om/metrics/snapshots')
  @HttpCode(200)
  snapshot(@Body() body: unknown) {
    return this.svc.snapshot(body);
  }

  @Get('om/metrics/snapshots')
  snapshots(@Query() query: unknown) {
    return this.svc.snapshots(query);
  }
}
