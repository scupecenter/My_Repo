import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { FieldUndoSettingsService } from './field-undo-settings.service';

/** Settings, Registers > Undo last change: the minutes a field change can be undone (contract tag `settings`, migration 0973). */
@Controller('settings')
export class FieldUndoSettingsController {
  constructor(private readonly svc: FieldUndoSettingsService) {}

  @Get('field-undo')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('field-undo')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
