import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import { Header } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ScheduleHealthService } from './schedule-health.service';

/** Schedule health: the read-only warnings and their thresholds (contract tag `dashboard` for the figures, `settings` for the thresholds; migration 9534). */
@Controller()
export class ScheduleHealthController {
  constructor(private readonly svc: ScheduleHealthService) {}

  @Get('dashboard/schedule-health')
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.get(auth, q);
  }

  @Get('settings/schedule-health')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/schedule-health')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
