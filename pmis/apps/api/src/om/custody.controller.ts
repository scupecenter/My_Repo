import {
  Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmCustodyService } from './custody.service';

/** O&M/ALM PR2 (999721): Site Hub hierarchy + custody ledger; off by default. */
@Controller()
export class OmCustodyController {
  constructor(private readonly svc: OmCustodyService) {}

  private site(id: string): string {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return id;
  }

  @Get('om/custody')
  view() { return this.svc.publicView(); }

  @Get('settings/om')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/om')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('om/sites/:siteId/hierarchy')
  hierarchy(@Param('siteId') siteId: string) {
    return this.svc.hierarchy(this.site(siteId));
  }

  @Put('om/sites/:siteId/hierarchy')
  setHierarchy(@Param('siteId') siteId: string, @Body() body: unknown) {
    return this.svc.setHierarchy(this.site(siteId), body);
  }

  @Get('om/sites/:siteId/custody')
  custody(@Param('siteId') siteId: string, @Query('discipline') discipline?: string) {
    return this.svc.custodyState(this.site(siteId), discipline);
  }

  @Post('om/sites/:siteId/custody/transfers')
  @HttpCode(201)
  record(@Param('siteId') siteId: string, @Body() body: unknown) {
    return this.svc.recordCustody(this.site(siteId), body);
  }

  @Get('om/sites/:siteId/custody/history')
  history(@Param('siteId') siteId: string, @Query('discipline') discipline?: string) {
    return this.svc.custodyHistory(this.site(siteId), discipline);
  }
}
