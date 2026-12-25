import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { BatchHandoverService } from './batch-handover.service';

/** Batch Handover (O&M 3/8, migration 999733): off by default, per-item decisions. */
@Controller()
export class BatchHandoverController {
  constructor(private readonly svc: BatchHandoverService) {}

  @Get('settings/batch-handover')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/batch-handover')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('handover-batches')
  @HttpCode(201)
  createBatch(@Body() body: unknown) {
    return this.svc.createBatch(body);
  }

  @Get('handover-batches')
  listBatches(@Query('trigger_kind') trigger?: string) {
    return this.svc.listBatches(trigger);
  }

  @Get('handover-batches/:id')
  getBatch(@Param('id') id: string) {
    return this.svc.getBatch(id);
  }

  @Get('handover-batches/:id/readiness')
  readiness(@Param('id') id: string) {
    return this.svc.readiness(id);
  }

  @Post('handover-batches/:id/items')
  @HttpCode(200)
  addItems(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.addItems(id, body);
  }

  @Post('handover-batch-items/:id/dossier')
  @HttpCode(200)
  freezeDossier(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.freezeDossier(id, body);
  }

  @Post('handover-batch-items/:id/decide')
  @HttpCode(200)
  decide(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.decide(id, body);
  }
}
