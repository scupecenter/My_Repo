import {
  Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { OmMetricsService } from './om-metrics.service';
import { OmAuditPackService } from './om-audit-pack.service';

/** O&M metrics (999748, PR6): Uptime/MTTR/MTBF/SLA/DLP aging reports. Off by default. */
@Controller()
export class OmMetricsController {
  constructor(
    private readonly svc: OmMetricsService,
    private readonly audit: OmAuditPackService,
  ) {}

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

  @Post('om/audit-packs')
  @HttpCode(200)
  createAuditPack(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.audit.create(auth, body);
  }

  @Get('om/audit-packs')
  listAuditPacks(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.audit.list(auth, query);
  }

  @Get('om/audit-packs/:id/download')
  async downloadAuditPack(
    @Auth() auth: AuthContext, @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const zip = await this.audit.download(auth, id);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="audit-pack-${id}.zip"`);
    return zip;
  }

  @Post('om/audit-packs/:id/revoke')
  @HttpCode(200)
  revokeAuditPack(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.audit.revoke(auth, id);
  }

  @Get('om/tco-summary')
  tcoSummary(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.audit.tco(auth, query);
  }
}
