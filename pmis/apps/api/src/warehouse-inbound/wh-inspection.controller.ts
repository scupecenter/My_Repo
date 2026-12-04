import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhInspectionService, WhInspectionState } from './wh-inspection.service';

/** Contract `warehouse` (0.15.3430, migration 3430): quality inspection on receipt. */
@Controller('warehouse')
export class WhInspectionController {
  constructor(private readonly svc: WhInspectionService) {}

  @Get('inbound/inspection-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhInspectionState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('inbound/inspection-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhInspectionState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('inbound/inspections')
  queue(@Query() q: Q) {
    return this.svc.queue(q);
  }

  @Post('inbound/inspections/:lineId')
  inspect(@Auth() auth: AuthContext, @Param('lineId') lineId: string, @Body() body: unknown) {
    return this.svc.inspect(auth, lineId, body);
  }
}
