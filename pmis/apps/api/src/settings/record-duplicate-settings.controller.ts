import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { RecordDuplicateSettingsService } from './record-duplicate-settings.service';

/** Settings, Registers > Duplicate: the most copies one Duplicate action may make (contract tag `settings`, migration 0972). */
@Controller('settings')
export class RecordDuplicateSettingsController {
  constructor(private readonly svc: RecordDuplicateSettingsService) {}

  @Get('record-duplicate')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('record-duplicate')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
