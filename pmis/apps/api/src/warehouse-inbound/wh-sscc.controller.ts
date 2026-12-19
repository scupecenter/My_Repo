import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { WhSsccService, WhSsccState } from './wh-sscc.service';

/** Contract `warehouse` (0.15.3550, migration 3550): SSCC pallet labels and scan-to-receive. */
@Controller('warehouse/inbound')
export class WhSsccController {
  constructor(private readonly svc: WhSsccService) {}

  @Get('sscc-settings')
  async state(@Res({ passthrough: true }) res: Response): Promise<WhSsccState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('sscc-settings')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WhSsccState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('receipts/:movementId/pallet-labels')
  labels(@Auth() auth: AuthContext, @Param('movementId') id: string) {
    return this.svc.labels(auth, id);
  }

  @Post('receipts/:movementId/pallet-labels')
  @HttpCode(200)
  printLabels(@Auth() auth: AuthContext, @Param('movementId') id: string) {
    return this.svc.printLabels(auth, id);
  }

  @Get('receipts/:movementId/receive-progress')
  progress(@Auth() auth: AuthContext, @Param('movementId') id: string) {
    return this.svc.progress(auth, id);
  }

  @Get('receive-worklist')
  worklist(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.worklist(auth, q);
  }

  @Get('pallet-find')
  find(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.svc.find(auth, q);
  }

  @Put('pallets/:id/sscc')
  assign(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.assign(auth, id, body);
  }

  @Post('pallets/:id/scans')
  @HttpCode(200)
  scan(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.scan(auth, id, body);
  }

  @Post('pallets/:id/receive')
  @HttpCode(200)
  receive(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.receive(auth, id, body);
  }
}
