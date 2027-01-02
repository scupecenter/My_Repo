import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AccessService } from '../access/access.service';
import { SiteSignService } from './site-sign.service';
import { QrLabelsService } from '../trust/qr-labels.service';

/** ISDP-04 (0.15.12233): Site Sign - signed site receipt (POD) of a DN, barcode/QR lines, photos, geofence, packaging. */
@Controller()
export class SiteSignController {
  constructor(private readonly svc: SiteSignService, private readonly qr: QrLabelsService, private readonly access: AccessService) {}

  @Get('warehouse/site-sign/settings')
  view(@Auth() auth: AuthContext) { return this.svc.publicView(auth); }

  @Get('settings/warehouse-site-sign')
  async getSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(auth);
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
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.list(auth, q); }

  @Get('warehouse/site-sign/summary')
  summary(@Auth() auth: AuthContext) { return this.svc.summary(auth); }

  @Get('warehouse/site-sign/dn/:movementId')
  dn(@Auth() auth: AuthContext, @Param('movementId') movementId: string) { return this.svc.dn(auth, movementId); }

  @Post('warehouse/site-sign')
  create(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.create(auth, body); }

  @Get('warehouse/site-sign/claims')
  claims(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.claims(auth, q); }

  @Post('warehouse/site-sign/claims')
  createClaim(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createClaim(auth, body); }

  @Post('warehouse/site-sign/claims/:claimId/status')
  claimStatus(@Auth() auth: AuthContext, @Param('claimId') claimId: string, @Body() body: unknown) { return this.svc.claimStatus(auth, claimId, body); }

  /** Trust 19: field scan of a signed QR label — integrity, live status (revoked/superseded), last update. */
  @Post('warehouse/site-sign/scan-qr')
  async scanQr(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    return this.qr.scan(auth, { ...((body ?? {}) as Record<string, unknown>), family: 'site_sign' });
  }

  @Post('warehouse/site-sign/issue-qr')
  async issueQr(@Auth() auth: AuthContext, @Body() body: unknown) {
    await this.access.requireModuleView(auth, 'warehouse');
    return this.qr.issue(auth, { ...((body ?? {}) as Record<string, unknown>), family: 'site_sign' });
  }

  @Post('warehouse/site-sign/ask-draft')
  ask(@Body() body: unknown) { return this.svc.ask(body); }
}
