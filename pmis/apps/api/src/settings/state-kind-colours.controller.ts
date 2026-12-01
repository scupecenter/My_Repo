import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { StateKindColoursService } from './state-kind-colours.service';

/** Settings, Lists: the global colour override of each state kind (FR-4 step 3, contract tag `settings`, 0.15.1384, migration 1384). */
@Controller('settings')
export class StateKindColoursController {
  constructor(private readonly svc: StateKindColoursService) {}

  @Get('state-kind-colours')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('state-kind-colours')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
