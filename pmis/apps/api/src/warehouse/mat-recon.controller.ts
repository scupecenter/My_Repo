import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MatDeliveryRow, MatReconService, MatReconRow, MatReconSettings } from './mat-recon.service';

/** Contract `warehouse` (0.15.3300, migration 3300): the computed material reconciliation of a site and its two switches. */
@Controller('warehouse/reconciliation')
export class MatReconController {
  constructor(private readonly svc: MatReconService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<MatReconSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<MatReconSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('sites/:site_id')
  forSite(@Param('site_id', new ParseUUIDPipe()) siteId: string): Promise<{ computed: boolean; per_site_boq: boolean; items: MatReconRow[] }> {
    return this.svc.forSite(siteId);
  }

  @Get('sites/:site_id/delivery')
  delivery(@Param('site_id', new ParseUUIDPipe()) siteId: string): Promise<{ computed: boolean; items: MatDeliveryRow[] }> {
    return this.svc.deliveryForSite(siteId);
  }

  @Post('sites/:site_id/override')
  override(@Param('site_id', new ParseUUIDPipe()) siteId: string, @Body() body: unknown): Promise<{ logged: true }> {
    return this.svc.logOverride(siteId, body);
  }
}
