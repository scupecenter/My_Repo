import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SiteSignService } from './site-sign.service';

/** ISDP-04 (0.15.12231): Site Sign - signed site receipt (POD) of a DN, barcode/QR lines, photos, geofence, packaging. */
@Controller()
export class SiteSignController {
  constructor(private readonly svc: SiteSignService) {}

  @Get('warehouse/site-sign/settings')
  view() { return this.svc.publicView(); }

  @Get('settings/warehouse-site-sign')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/warehouse-site-sign')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('warehouse/site-sign')
  list(@Query() q: Record<string, unknown>) { return this.svc.list(q); }

  @Get('warehouse/site-sign/summary')
  summary() { return this.svc.summary(); }

  @Get('warehouse/site-sign/dn/:movementId')
  dn(@Param('movementId') movementId: string) { return this.svc.dn(movementId); }

  @Post('warehouse/site-sign')
  create(@Body() body: unknown) { return this.svc.create(body); }

  @Get('warehouse/site-sign/claims')
  claims(@Query() q: Record<string, unknown>) { return this.svc.claims(q); }

  @Post('warehouse/site-sign/claims')
  createClaim(@Body() body: unknown) { return this.svc.createClaim(body); }

  @Post('warehouse/site-sign/claims/:claimId/status')
  claimStatus(@Param('claimId') claimId: string, @Body() body: unknown) { return this.svc.claimStatus(claimId, body); }

  @Post('warehouse/site-sign/ask-draft')
  ask(@Body() body: unknown) { return this.svc.ask(body); }
}
