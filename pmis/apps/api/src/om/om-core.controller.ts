import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmCoreService } from './om-core.service';

/**
 * O&M core (migration 999721): dual custody + Batch Handover
 * (Send -> Review -> Confirm). Off by default; noun routes only.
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

  @Post('om/handover-batches')
  @HttpCode(201)
  createBatch(@Body() body: unknown) {
    return this.svc.createBatch(body);
  }

  @Get('om/handover-batches/:id')
  getBatch(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.getBatch(id);
  }

  @Post('om/handover-batches/:id/decisions')
  @HttpCode(200)
  decideBatch(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.decideBatch(id, body);
  }

  @Post('om/handover-batches/:id/confirmation')
  @HttpCode(200)
  confirmBatch(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.confirmBatch(id, body);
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
