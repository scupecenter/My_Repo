import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhImportService } from './wh-import.service';
import { WhPackingService, WhPackingState } from './wh-packing.service';

/** Contract `warehouse` (0.15.3250, migration 3250): packs and pallets setting, the shipment view, item variants (aliases of one primary code). */
@Controller('warehouse')
export class WhPackingController {
  constructor(private readonly svc: WhPackingService, private readonly imp: WhImportService) {}

  @Get('inbound/packing-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhPackingState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('inbound/packing-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhPackingState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('inbound/shipments')
  shipments(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.shipments(auth, q);
  }

  @Get('inbound/shipments/:entityId')
  shipment(@Auth() auth: AuthContext, @Param('entityId') entityId: string) {
    return this.svc.shipment(auth, entityId);
  }

  @Get('inbound/packing-problems')
  problems(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.problems(auth, q);
  }

  @Get('items/:id/variants')
  variants(@Param('id') id: string) {
    return this.svc.variants(id);
  }

  @Put('items/:id/variants')
  saveVariant(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveVariant(auth, id, body);
  }

  @Get('item-lookup')
  find(@Query() q: Q) {
    return this.svc.find(q);
  }

  /** 0.15.3380: the bulk retro import of receipts (dry_run answers without creating). */
  @Post('inbound/import')
  import(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.imp.run(auth, body);
  }
}
