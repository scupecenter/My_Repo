import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { BiFeedSettingDto, BiOdataSettingDto, BiSettingsService, BiTombstonesListDto, BiTombstonesSettingDto } from '../bi/bi-settings.service';

/** The BI feed setting (migration 1701), System Admin only. */
@Controller()
export class BiSettingsController {
  constructor(private readonly svc: BiSettingsService) {}

  @Get('settings/bi-feed')
  async get(@Res({ passthrough: true }) res: Response): Promise<BiFeedSettingDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/bi-feed')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<BiFeedSettingDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** The per-dataset OData allowlist (ERP-SET-Odata-001, migration 9789), System Admin only. */
  @Get('settings/bi-odata')
  async getOdata(@Res({ passthrough: true }) res: Response): Promise<BiOdataSettingDto> {
    const r = await this.svc.getOdata();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/bi-odata')
  async putOdata(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<BiOdataSettingDto> {
    const r = await this.svc.setOdata(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** The tombstone wiring (migration 202701021315, table 1842): recording switch, retention and the admin list, System Admin only. */
  @Get('settings/bi-tombstones')
  async getTombstones(@Res({ passthrough: true }) res: Response): Promise<BiTombstonesSettingDto> {
    const r = await this.svc.getTombstones();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/bi-tombstones')
  async putTombstones(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<BiTombstonesSettingDto> {
    const r = await this.svc.setTombstones(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/bi-tombstones/list')
  async listTombstones(@Query() query: unknown): Promise<BiTombstonesListDto> {
    return this.svc.listTombstones(query);
  }
}
