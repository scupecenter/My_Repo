import { Controller, Get, Headers, Post, Put, Query, Res, Body } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AccessTransparencyService, IdentityCensusSettingsDto, ViewLogSettingsDto } from './access-transparency.service';

/** Contract `settings` (0.15.899, migration 0899): access transparency — access explanation, access review, the who-viewed log setting and its rows. */
@Controller()
export class AccessTransparencyController {
  constructor(private readonly svc: AccessTransparencyService) {}

  @Get('settings/access-explanation')
  explain(@Query() query: unknown) {
    return this.svc.explain(query);
  }

  @Get('settings/access-review')
  review(@Query('module') module: string) {
    return this.svc.review(module);
  }

  @Get('settings/view-log-settings')
  async getViewLogSettings(@Res({ passthrough: true }) res: Response): Promise<ViewLogSettingsDto> {
    const r = await this.svc.getViewLogSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/view-log-settings')
  async setViewLogSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ViewLogSettingsDto> {
    const r = await this.svc.setViewLogSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/identity-census-settings')
  async getIdentityCensusSettings(@Res({ passthrough: true }) res: Response): Promise<IdentityCensusSettingsDto> {
    const r = await this.svc.getIdentityCensusSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/identity-census-settings')
  async setIdentityCensusSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<IdentityCensusSettingsDto> {
    const r = await this.svc.setIdentityCensusSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/identity-census')
  identityCensus(@Query() query: unknown) {
    return this.svc.identityCensus(query);
  }

  @Post('settings/identity-census/export')
  exportIdentityCensus(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.exportIdentityCensus(auth, body);
  }

  @Get('settings/view-log')
  viewLog(@Query('entity_type') entityType: string | undefined, @Query('limit') limit?: string) {
    const n = limit === undefined ? undefined : Number.parseInt(limit, 10);
    return this.svc.viewLog(entityType, Number.isFinite(n) ? n : undefined);
  }
}
