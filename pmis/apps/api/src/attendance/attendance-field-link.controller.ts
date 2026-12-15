import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader, parseIfMatch } from '../common/etag';
import { AttendanceFieldLinkService } from './attendance-field-link.service';

type Json = Record<string, unknown>;

/**
 * ISDP-07 (migration 9957, tag attendance). A person links only their own punch; the settings
 * are admin.settings, the distance report and dashboard are admin.settings or attendance.read
 * (region-scoped in SQL). The Ask door returns a draft only and writes nothing.
 */
@Controller()
export class AttendanceFieldLinkController {
  constructor(private readonly svc: AttendanceFieldLinkService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Post('me/attendance/clock-in-field')
  @HttpCode(201)
  clockInField(@Body() body: unknown) {
    return this.svc.clockInField(body);
  }

  @Post('me/attendance/entries/:id/field-link')
  @HttpCode(201)
  link(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.link(id, body);
  }

  @Get('admin/attendance/field-link/config')
  async config(@Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.config());
  }

  @Put('admin/attendance/field-link/config')
  async saveConfig(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.saveConfig(parseIfMatch(ifMatch), body));
  }

  @Get('admin/attendance/distance-report')
  distanceReport(@Query('from') from: string | undefined, @Query('to') to: string | undefined, @Query('site_id') site: string | undefined) {
    return this.svc.distanceReport(from, to, site);
  }

  @Get('admin/attendance/field-dashboard')
  dashboard() {
    return this.svc.dashboard();
  }

  @Post('admin/attendance/field-ask-draft')
  @HttpCode(200)
  askDraft(@Body() body: unknown) {
    return this.svc.askDraft(body);
  }
}
