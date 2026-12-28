import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { OmHandoverService } from './handover.service';

/** O&M/ALM PR3 (999722): PAC/DLP/FAC batch handover; off by default, doors decide. */
@Controller()
export class OmHandoverController {
  constructor(private readonly svc: OmHandoverService) {}

  @Get('om/handover')
  view() { return this.svc.publicView(); }

  @Get('settings/om-handover')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/om-handover')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('om/handover/batches')
  list(@Query('project_id') projectId?: string, @Query('site_id') siteId?: string) {
    if (projectId && !uuidSchema.safeParse(projectId).success) throw problems.notFound();
    if (siteId && !uuidSchema.safeParse(siteId).success) throw problems.notFound();
    return this.svc.listBatches(projectId, siteId);
  }

  @Post('om/handover/batches')
  create(@Body() body: unknown) { return this.svc.createBatch(body); }

  @Get('om/handover/batches/:id')
  get(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.getBatch(id);
  }

  @Post('om/handover/batches/:id/items')
  @HttpCode(200)
  addItems(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.addItems(id, body);
  }

  @Post('om/handover/items/:itemId/decide')
  @HttpCode(200)
  decide(@Param('itemId') itemId: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(itemId).success) throw problems.notFound();
    return this.svc.decideItem(itemId, body);
  }

  @Post('om/handover/batches/:id/dossier')
  @HttpCode(200)
  dossier(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.freezeDossier(id, body);
  }

  @Post('om/handover/batches/:id/readiness')
  @HttpCode(200)
  readiness(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.saveReadiness(id, body);
  }

  @Get('om/handover/pm-plan-shape')
  pmPlanShape() { return this.svc.pmPlanShape(); }

  @Get('om/handover/pm-templates')
  listPmTemplates() { return this.svc.listPmTemplates(); }

  @Post('om/handover/pm-templates')
  @HttpCode(200)
  savePmTemplate(@Body() body: unknown) { return this.svc.savePmTemplate(body); }

  @Delete('om/handover/pm-templates/:id')
  deletePmTemplate(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.deletePmTemplate(id);
  }

  @Post('om/handover/batches/:id/handover-assets')
  @HttpCode(200)
  applyHandoverAssets(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.applyHandoverAssets(id);
  }

  @Post('om/handover/batches/:id/finalize')
  @HttpCode(200)
  finalize(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.finalize(id, body);
  }
}
