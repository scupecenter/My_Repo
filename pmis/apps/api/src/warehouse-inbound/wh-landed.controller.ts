import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { oneParam, type Query as Q } from '../common/query';
import { WhLandedService, WhLandedState } from './wh-landed.service';

/** Contract `warehouse` (0.15.3580, migration 3580): landed cost of a shipment. */
@Controller('warehouse')
export class WhLandedController {
  constructor(private readonly svc: WhLandedService) {}

  @Get('inbound/landed-cost-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhLandedState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('inbound/landed-cost-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhLandedState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('inbound/shipments/:entityId/landed-cost')
  view(@Auth() auth: AuthContext, @Param('entityId') entityId: string) {
    return this.svc.view(auth, entityId);
  }

  @Put('inbound/shipments/:entityId/costs')
  saveCosts(@Auth() auth: AuthContext, @Param('entityId') entityId: string, @Body() body: unknown) {
    return this.svc.saveCosts(auth, entityId, body);
  }

  @Post('inbound/shipments/:entityId/costs/recompute')
  recompute(@Auth() auth: AuthContext, @Param('entityId') entityId: string, @Body() body: unknown) {
    return this.svc.recompute(auth, entityId, body);
  }

  @Put('inbound/lines/:lineId/landed-override')
  override(@Auth() auth: AuthContext, @Param('lineId') lineId: string, @Body() body: unknown) {
    return this.svc.setOverride(auth, lineId, body);
  }

  @Put('items/:id/weight')
  weight(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.setItemWeight(auth, id, body);
  }

  @Get('inbound/stock-valuation')
  valuation(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.valuation(auth, oneParam(q, 'item_id'));
  }

  @Get('inbound/landed-finance')
  finance(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.finance(auth, oneParam(q, 'order_id'));
  }
}
