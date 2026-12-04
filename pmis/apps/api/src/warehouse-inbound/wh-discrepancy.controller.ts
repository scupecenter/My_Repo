import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhDiscrepancyService, WhDiscrepancyState } from './wh-discrepancy.service';

/** Contract `warehouse` (0.15.3470, migration 3470): discrepancy reason codes on a receipt variance, with a supplier claim status and a report. */
@Controller('warehouse')
export class WhDiscrepancyController {
  constructor(private readonly svc: WhDiscrepancyService) {}

  @Get('inbound/discrepancy-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhDiscrepancyState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('inbound/discrepancy-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhDiscrepancyState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('inbound/discrepancy-suggest')
  suggest(@Query() q: Q) {
    return this.svc.suggest(q);
  }

  @Get('inbound/discrepancies')
  report(@Query() q: Q) {
    return this.svc.report(q);
  }

  @Post('inbound/discrepancies')
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, null, body);
  }

  @Put('inbound/discrepancies/:id')
  update(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(auth, id, body);
  }
}
