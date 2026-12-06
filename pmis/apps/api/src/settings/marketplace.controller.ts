import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { MarketplaceService } from './marketplace.service';

/**
 * FT-32 (contract 0.15.5072): the App Marketplace (سوق الإضافات), Administration > Settings > Screens > App Marketplace. One catalogue of every
 * optional part of the system, each card naming the Settings screen that owns it, its permissions, external state, data policy, dependencies,
 * approval, security, rollback and release notes. The catalogue stores no switch of its own; the one global external kill switch
 * (`integrations.external_suspended`, System Admin only) has its own two routes below.
 */
@Controller('settings')
export class MarketplaceController {
  constructor(private readonly svc: MarketplaceService) {}

  @Get('marketplace')
  get() {
    return this.svc.get();
  }

  @Get('marketplace/external-suspended')
  async getExternalSuspended(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getExternalSuspended();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('marketplace/external-suspended')
  async setExternalSuspended(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setExternalSuspended(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
