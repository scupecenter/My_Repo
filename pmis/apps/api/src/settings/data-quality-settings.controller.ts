import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { DataQualityService, DataQualityAnomalySettingsDto, DataQualitySettingsDto, DataQualityTrendsDto } from '../data-quality/data-quality.service';

/** Contract 0.15.538 (migration 0476): the read-only Data quality report and its settings. C5-8 (migration 10521) adds the trends settings, trend series, alerts and snapshot prune; C5-9 (migration 10522) adds the anomaly settings, list and acknowledge. */
@Controller()
export class DataQualitySettingsController {
  constructor(private readonly svc: DataQualityService) {}

  @Get('settings/data-quality')
  async settings(@Res({ passthrough: true }) res: Response): Promise<DataQualitySettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/data-quality')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<DataQualitySettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/data-quality/trends')
  async trendsSettings(@Res({ passthrough: true }) res: Response): Promise<DataQualityTrendsDto> {
    const r = await this.svc.getTrendsSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/data-quality/trends')
  async setTrendsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<DataQualityTrendsDto> {
    const r = await this.svc.setTrendsSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/data-quality/anomaly')
  async anomalySettings(@Res({ passthrough: true }) res: Response): Promise<DataQualityAnomalySettingsDto> {
    const r = await this.svc.getAnomalySettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/data-quality/anomaly')
  async setAnomalySettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<DataQualityAnomalySettingsDto> {
    const r = await this.svc.setAnomalySettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
