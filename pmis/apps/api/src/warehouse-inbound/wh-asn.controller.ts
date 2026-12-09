import { Body, Controller, Get, Headers, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhAsnService, WhAsnState } from './wh-asn.service';

/** Contract `warehouse` (0.15.3450, migration 3450): the advance shipping notice (expected lines, receipt pre-fill, variance). */
@Controller('warehouse')
export class WhAsnController {
  constructor(private readonly svc: WhAsnService) {}

  @Get('inbound/asn-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhAsnState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('inbound/asn-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhAsnState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('inbound/asn')
  prefill(@Query() q: Q) {
    return this.svc.prefill(q);
  }

  @Get('inbound/asn-variance')
  variance(@Query() q: Q) {
    return this.svc.variance(q);
  }

  @Put('inbound/asn/:shipmentNo')
  save(@Auth() auth: AuthContext, @Param('shipmentNo') shipmentNo: string, @Body() body: unknown) {
    return this.svc.save(auth, shipmentNo, body);
  }
}
