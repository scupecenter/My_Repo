import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader, parseIfMatch } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { AttendanceService } from './attendance.service';

type Json = Record<string, unknown>;

/**
 * M4 Attendance (contract 0.15.9416, tag attendance). A person punches only for themselves; the settings, the daily report, the payroll file,
 * the off-site decision and the adjustment are admin.settings doors. The database re-checks everything.
 */
@Controller()
export class AttendanceController {
  constructor(private readonly svc: AttendanceService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Get('me/attendance')
  today() {
    return this.svc.today();
  }

  @Get('me/attendance/sites')
  async sites() {
    return { items: await this.svc.sites() };
  }

  @Post('me/attendance/clock-in')
  @HttpCode(201)
  clockIn(@Body() body: unknown) {
    return this.svc.clockIn(body);
  }

  @Post('me/attendance/clock-out')
  @HttpCode(200)
  clockOut(@Body() body: unknown) {
    return this.svc.clockOut(body);
  }

  @Get('admin/attendance/config')
  async config(@Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.config());
  }

  @Put('admin/attendance/config')
  async saveConfig(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.saveConfig(parseIfMatch(ifMatch), body));
  }

  @Get('admin/attendance/daily')
  daily(@Query('date') date: string | undefined, @Query('site_id') site: string | undefined) {
    return this.svc.daily(date, site);
  }

  @Get('admin/attendance/holidays')
  holidays(@Query('year') year: string | undefined) {
    return this.svc.holidays(year);
  }

  @Get('admin/attendance/exceptions')
  exceptions(@Query('from') from: string | undefined, @Query('to') to: string | undefined) {
    return this.svc.exceptions(from, to);
  }

  @Get('admin/attendance/register')
  register(@Query('perspective') perspective: string | undefined, @Query('project_id') projectId: string | undefined,
    @Query('from') from: string | undefined, @Query('to') to: string | undefined, @Query('search') search: string | undefined) {
    return this.svc.register(perspective, projectId, from, to, search);
  }

  @Post('admin/attendance/linkage')
  @HttpCode(200)
  linkage(@Body() body: unknown) {
    return this.svc.linkageSet(body);
  }

  @Get('admin/attendance/payroll')
  payroll(@Query('month') month: string | undefined) {
    return this.svc.payroll(month);
  }

  @Get('admin/attendance/payroll.csv')
  async payrollCsv(@Query('month') month: string | undefined, @Res({ passthrough: true }) res: Response) {
    const csv = await this.svc.payrollCsv(month);
    downloadHeaders(res, { name: `attendance-${String(month)}.csv`, contentType: 'text/csv; charset=utf-8' });
    return csv;
  }

  @Get('admin/attendance/approvals')
  approvals(@Query('status') status: string | undefined, @Query('from') from: string | undefined, @Query('to') to: string | undefined) {
    return this.svc.approvals(status, from, to);
  }

  @Post('admin/attendance/entries/decide-many')
  @HttpCode(200)
  decideMany(@Body() body: unknown) {
    return this.svc.decideMany(body);
  }

  @Post('admin/attendance/entries/:id/decide')
  @HttpCode(200)
  decide(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.decide(id, body);
  }

  @Post('admin/attendance/entries/:id/adjust')
  @HttpCode(200)
  adjust(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.adjust(id, body);
  }
}
