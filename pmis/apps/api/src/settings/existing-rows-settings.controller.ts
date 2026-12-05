import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { ExistingRowsSettingsService } from './existing-rows-settings.service';

/** Settings, Data > Imports: what a row that matches an existing record does (DAY1-8, contract 0.15.4231, migration 4231). */
@Controller('settings')
export class ExistingRowsSettingsController {
  constructor(private readonly svc: ExistingRowsSettingsService) {}

  @Get('existing-rows')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('existing-rows')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
