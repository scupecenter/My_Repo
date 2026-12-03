import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhInboundService, WhInboundState } from './wh-inbound.service';

/** Contract `warehouse` (0.15.3240, migration 3240): the inbound shipment setting and the completeness report. */
@Controller('warehouse/inbound')
export class WhInboundController {
  constructor(private readonly svc: WhInboundService) {}

  @Get('settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhInboundState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhInboundState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('report')
  report(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.report(auth, q);
  }
}
