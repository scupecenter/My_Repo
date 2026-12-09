import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SiteRollupsService } from './site-rollups.service';

/** Site rollup/lookup cards and their catalogue (contract tag `sites` for the cards, `settings` for the catalogue; migration 9534). */
@Controller()
export class SiteRollupsController {
  constructor(private readonly svc: SiteRollupsService) {}

  @Get('sites/:id/rollups')
  getForSite(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.getForSite(auth, id);
  }

  @Get('settings/site-rollups')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/site-rollups')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
