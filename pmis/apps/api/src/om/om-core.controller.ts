import { Body, Controller, Get, Headers, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmCoreService } from './om-core.service';

/**
 * O&M core (migration 999721): dual custody + CMDB. Batch Handover has
 * one state machine only (999722 family, REL-23): the legacy
 * /om/handover-batches routes are deleted. Off by default.
 */
@Controller()
export class OmCoreController {
  constructor(private readonly svc: OmCoreService) {}

  @Get('om/core')
  view() {
    return this.svc.publicView();
  }

  @Get('settings/om-core')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/om-core')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('om/sites/:siteId/cmdb')
  cmdb(@Param('siteId') siteId: string) {
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound();
    return this.svc.cmdb(siteId);
  }

  @Put('om/sites/:siteId/cmdb/assets/:assetId/identity')
  assignAssetIdentity(@Param('siteId') siteId: string,
    @Param('assetId') assetId: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(siteId).success
        || !uuidSchema.safeParse(assetId).success) {
      throw problems.notFound();
    }
    return this.svc.assignAssetIdentity(siteId, assetId, body);
  }

  @Get('om/sites/:siteId/cmdb/blast-radius')
  cmdbBlastRadius(@Param('siteId') siteId: string, @Query('asset_id') assetId?: string) {
    if (!uuidSchema.safeParse(siteId).success || !uuidSchema.safeParse(assetId).success) {
      throw problems.notFound();
    }
    return this.svc.cmdbBlastRadius(siteId, assetId as string);
  }
}
