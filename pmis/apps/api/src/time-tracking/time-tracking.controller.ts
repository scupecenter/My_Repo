import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { TimeEntryDto, TimeTrackingService, TimeTrackingSettingsDto } from './time-tracking.service';

/** Contract 0.15.830 (time tracking, N-056): the caller's own time entries. */
@Controller()
export class TimeTrackingController {
  constructor(private readonly svc: TimeTrackingService) {}

  @Get('settings/time-tracking')
  async settings(@Res({ passthrough: true }) res: Response): Promise<TimeTrackingSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/time-tracking')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TimeTrackingSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('time-entries')
  list(@Query() q: Record<string, unknown>): Promise<{ items: TimeEntryDto[] }> {
    return this.svc.list(q);
  }

  @Post('time-entries')
  @HttpCode(201)
  add(@Body() body: unknown): Promise<TimeEntryDto> {
    return this.svc.add(body);
  }

  @Post('time-entries/start')
  @HttpCode(201)
  start(@Body() body: unknown): Promise<TimeEntryDto> {
    return this.svc.start(body);
  }

  @Post('time-entries/stop')
  @HttpCode(200)
  stop(@Body() body: unknown): Promise<TimeEntryDto> {
    return this.svc.stop(body);
  }

  @Patch('time-entries/:id')
  update(@Param('id') id: string, @Body() body: unknown): Promise<TimeEntryDto> {
    return this.svc.update(id, body);
  }

  @Post('time-entries/:id/void')
  @HttpCode(200)
  void(@Param('id') id: string): Promise<TimeEntryDto> {
    return this.svc.void(id);
  }
}
