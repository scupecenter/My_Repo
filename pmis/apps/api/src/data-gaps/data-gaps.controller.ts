import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { DataGapsService, type DataGapsSettingsDto } from './data-gaps.service';

/** The data_gaps engine (migration 202701021245): Settings > Data > Data gaps, findings, scans, dashboard summary, streaming export. */
@Controller()
export class DataGapsController {
  constructor(private readonly svc: DataGapsService) {}

  @Get('settings/data-gaps')
  async settings(@Res({ passthrough: true }) res: Response): Promise<DataGapsSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/data-gaps')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
                    @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<DataGapsSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/data-gaps/rules')
  rules() { return this.svc.rules(); }

  @Post('settings/data-gaps/rules')
  createRule(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveRule(auth, null, ifMatch, body);
  }

  @Put('settings/data-gaps/rules/:id')
  updateRule(@Auth() auth: AuthContext, @Param('id') id: string,
             @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveRule(auth, id, ifMatch, body);
  }

  @Get('settings/data-gaps/findings')
  findings(@Query() q: Record<string, unknown>) { return this.svc.findings(q); }

  @Get('settings/data-gaps/findings/export.csv')
  async exportCsv(@Query() q: Record<string, unknown>, @Res() res: Response): Promise<void> {
    downloadHeaders(res, { name: 'data-gaps.csv', contentType: 'text/csv; charset=utf-8' });
    await this.svc.exportCsv(q, (chunk) => { res.write(chunk); });
    res.end();
  }

  @Get('settings/data-gaps/findings/:id')
  finding(@Param('id') id: string) { return this.svc.finding(id); }

  @Post('settings/data-gaps/findings/:id/act')
  act(@Auth() auth: AuthContext, @Param('id') id: string,
      @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.act(auth, id, ifMatch, body);
  }

  @Get('settings/data-gaps/scans')
  scans(@Query() q: Record<string, unknown>) { return this.svc.scans(q); }

  @Post('settings/data-gaps/scans')
  requestScan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.requestScan(auth, body); }

  @Get('dashboard/data-gaps')
  dashboard() { return this.svc.summary(); }
}
