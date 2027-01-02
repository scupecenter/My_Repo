import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { DailyPlanService } from '../daily-plan/daily-plan.service';

/** Settings > My Work > Daily Plan (0.15.67). */
@Controller('settings')
export class DailyPlanSettingsController {
  constructor(private readonly svc: DailyPlanService) {}

  @Get('daily-plan')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('pmo-cycle')
  async getPmoCycle(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.pmoCycleSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('pmo-cycle')
  async setPmoCycle(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setPmoCycleSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('daily-plan')
  async set(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
