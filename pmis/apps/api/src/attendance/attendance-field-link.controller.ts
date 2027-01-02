import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { AttendanceFieldLinkService } from './attendance-field-link.service';

type Json = Record<string, unknown>;

/**
 * ISDP-07 (migration 9957, tag attendance). A person links only their own punch to the explicitly
 * chosen task, Permit to Work and contractors team; the settings are admin.settings, the distance
 * report (JSON and CSV) and dashboard are admin.settings or attendance.read (region-scoped in
 * SQL). The Ask door returns a draft only and writes nothing.
 */
@Controller()
export class AttendanceFieldLinkController {
  constructor(private readonly svc: AttendanceFieldLinkService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Get('me/attendance/field-options')
  options(@Auth() auth: AuthContext, @Query('site_id') site: string | undefined) {
    return this.svc.options(auth, site);
  }

  @Post('me/attendance/clock-in-field')
  @HttpCode(201)
  clockInField(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.clockInField(auth, body);
  }

  @Post('me/attendance/entries/:id/field-link')
  @HttpCode(201)
  link(@Auth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.link(auth, id, body);
  }

  @Get('admin/attendance/field-link/config')
  async config(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.config(auth));
  }

  @Put('admin/attendance/field-link/config')
  async saveConfig(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.saveConfig(auth, parseIfMatch(ifMatch), body));
  }

  @Get('admin/attendance/distance-report')
  distanceReport(@Auth() auth: AuthContext, @Query('from') from: string | undefined, @Query('to') to: string | undefined, @Query('site_id') site: string | undefined) {
    return this.svc.distanceReport(auth, from, to, site);
  }

  @Get('admin/attendance/distance-report.csv')
  async distanceReportCsv(@Auth() auth: AuthContext, @Query('from') from: string | undefined, @Query('to') to: string | undefined, @Query('site_id') site: string | undefined, @Res({ passthrough: true }) res: Response) {
    const csv = await this.svc.distanceReportCsv(auth, from, to, site);
    downloadHeaders(res, { name: `attendance-distance-${String(from)}-${String(to)}.csv`, contentType: 'text/csv; charset=utf-8' });
    return csv;
  }

  @Get('admin/attendance/field-dashboard')
  dashboard(@Auth() auth: AuthContext) {
    return this.svc.dashboard(auth);
  }

  @Post('admin/attendance/field-ask-draft')
  @HttpCode(200)
  askDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.askDraft(auth, body);
  }
}
